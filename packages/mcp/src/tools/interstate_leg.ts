// One leg of an interstate, from one place on it to another, walked in travel order (#493). Built for the
// question people actually ask: "I'm driving I-35 from Wichita to Iowa; who along the way has an agreement?"
// The whole-route answer lists Task Force agreements by miles, which left the model to match counties by hand.
import { agencyOn, km100ToMi, patrolOn, segBits, spanLen, union, PATROL, type Agency, type Model, type Route, type Seg } from "shared/interstates";
import { ToolError } from "../envelope.ts";
import { agencyPage, type McpData, type ToolContext } from "../types.ts";

const ALL = { p: true, c: true, t: true };
// Gaps under a kilometer are seams between Census pieces, as in the explorer; stretches under half a mile are
// boundary slivers and fold into the stretch before them.
const SEAM = 10;
const SLIVER = 8;
// A stretch names the nearest labeled city within this many miles.
const NEAR_MI = 30;

export type Coverage = "task_force" | "other_agreement" | "none";
export type LegStretch = { state: string; start_mi: number; end_mi: number; miles: number; coverage: Coverage; near?: string; patrol?: string; agencies?: string[] };
export type LegAgency = { name: string; page: string; state: string; level: "county" | "town"; models: string[]; task_force: boolean; since: string; at_mi: number; miles: number };
export type Leg = {
  from: string;
  to: string;
  miles: number;
  task_force: { miles: number; share: number };
  any_agreement: { miles: number; share: number };
  // Runs of road in travel order, each with the strongest coverage on it: task_force (arrests on patrol),
  // other_agreement (jail-based models only) or none.
  stretches: LegStretch[];
  // Every local agency with an agreement on the leg, in the order you reach it.
  agencies: LegAgency[];
  patrols: { state: string; name: string; page: string; task_force_since: string; miles: number }[];
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\bft\b\.?/g, "fort")
    .replace(/\bst\b\.?/g, "saint")
    .replace(/[^a-z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

type End = { label: string; lo: number; hi: number };

function resolveEnd(r: Route, input: string, data: McpData, role: "from" | "to"): End {
  const raw = input.split(",")[0];
  const want = norm(raw);
  const city = r.cities.find((c) => norm(c.name) === want);
  if (city) return { label: city.name.replace(/\s+/g, " "), lo: city.m, hi: city.m };
  const code = input.trim().toUpperCase();
  const st = r.states.find((s) => s === code || norm(data.stateNames[s] ?? "") === norm(input));
  if (st) {
    const segs = r.segs.filter((s) => s.st === st);
    return { label: data.stateNames[st] ?? st, lo: Math.min(...segs.map((s) => s.m0)), hi: Math.max(...segs.map((s) => s.m1)) };
  }
  const cities = [...new Set(r.cities.map((c) => c.name.replace(/\s+/g, " ")))];
  throw new ToolError(
    `${role} ${JSON.stringify(input)} is not on ${r.r}'s map. Use a city the map labels (${cities.join(", ") || "none on this route"}) or a state it crosses (${r.states.join(", ")}); for a town in between, use the nearest of those or its state`,
  );
}

const mi = (units: number) => Math.round(km100ToMi(units));
const mi1 = (units: number) => Math.round(km100ToMi(units) * 10) / 10;
const RANK: Record<Coverage, number> = { none: 0, other_agreement: 1, task_force: 2 };

export function legAnswer(m: Model, r: Route, fromIn: string, toIn: string, data: McpData, ctx: ToolContext, dayIso: (d: number) => string): { leg: Leg; note: string } {
  const a = resolveEnd(r, fromIn, data, "from");
  const b = resolveEnd(r, toIn, data, "to");
  // A state as an end means its whole stretch, so the leg spans both ends' ranges.
  const lo = Math.min(a.lo, b.lo);
  const hi = Math.max(a.hi, b.hi);
  if (hi - lo < SEAM) throw new ToolError(`from and to are the same place on ${r.r}; give two places along it`);
  const forward = (a.lo + a.hi) / 2 <= (b.lo + b.hi) / 2;
  const dist = (pos: number) => (forward ? pos - lo : hi - pos);

  const tf = segBits(m, m.now, "tf", ALL);
  const any = segBits(m, m.now, "any", ALL);
  const segs = r.segs.filter((s) => s.m1 > lo && s.m0 < hi);
  const clip = (s: Seg): [number, number] => [Math.max(s.m0, lo), Math.min(s.m1, hi)];
  const local = (s: Seg) => s.ag.map((i) => m.agencies[i]).filter((ag) => agencyOn(ag, m.now, "any"));
  const coverage = (s: Seg): Coverage => (tf[s.i] ? "task_force" : any[s.i] ? "other_agreement" : "none");

  // Elementary intervals between every segment end, each with the strongest coverage of the segments over it
  // (TIGER draws a divided highway once per direction, so two segments can share a stretch).
  const cuts = [...new Set(segs.flatMap((s) => clip(s)))].sort((x, y) => x - y);
  type Piece = { p0: number; p1: number; st: string; cov: Coverage; patrol?: string; agencies: Set<string> };
  const pieces: Piece[] = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    const [p0, p1] = [cuts[k], cuts[k + 1]];
    const over = segs.filter((s) => s.m0 <= p0 && s.m1 >= p1);
    if (!over.length) continue;
    const best = over.reduce((x, y) => (RANK[coverage(y)] > RANK[coverage(x)] ? y : x));
    const patrolSeg = over.find((s) => tf[s.i] & PATROL);
    const names = new Set(over.flatMap((s) => local(s).map((ag) => ag.name)));
    pieces.push({ p0, p1, st: best.st, cov: coverage(best), patrol: patrolSeg && patrolOn(m.patrols[patrolSeg.st], m.now) ? m.patrols[patrolSeg.st].name : undefined, agencies: names });
  }
  if (!forward) pieces.reverse();

  // Merge into stretches by state and coverage, bridging seams and folding slivers into the stretch before.
  type Run = { st: string; cov: Coverage; d0: number; d1: number; len: number; patrol?: string; agencies: Set<string> };
  const runs: Run[] = [];
  for (const p of pieces) {
    const d0 = dist(forward ? p.p0 : p.p1);
    const d1 = dist(forward ? p.p1 : p.p0);
    const last = runs[runs.length - 1];
    const sliver = d1 - d0 < SLIVER;
    if (last && d0 - last.d1 < SEAM && ((last.st === p.st && last.cov === p.cov) || sliver)) {
      last.d1 = Math.max(last.d1, d1);
      last.len += d1 - d0;
      if (!sliver) {
        for (const n of p.agencies) last.agencies.add(n);
        last.patrol ??= p.patrol;
      }
      continue;
    }
    runs.push({ st: p.st, cov: p.cov, d0, d1, len: d1 - d0, patrol: p.patrol, agencies: new Set(p.agencies) });
  }
  // A run that is itself a sliver between two runs of the same kind joins them.
  for (let k = 1; k + 1 < runs.length; k++) {
    const [x, y, z] = [runs[k - 1], runs[k], runs[k + 1]];
    if (y.len < SLIVER && x.st === z.st && x.cov === z.cov) {
      x.d1 = z.d1;
      x.len += y.len + z.len;
      for (const n of z.agencies) x.agencies.add(n);
      runs.splice(k, 2);
      k--;
    }
  }
  const nearest = (d: number) => {
    const pos = forward ? lo + d : hi - d;
    const c = [...r.cities].sort((x, y) => Math.abs(x.m - pos) - Math.abs(y.m - pos))[0];
    return c && km100ToMi(Math.abs(c.m - pos)) <= NEAR_MI ? c.name.replace(/\s+/g, " ") : undefined;
  };
  const stretches: LegStretch[] = runs.map((x) => ({
    state: x.st,
    start_mi: mi(x.d0),
    end_mi: mi(x.d1),
    miles: mi(x.len),
    coverage: x.cov,
    near: nearest((x.d0 + x.d1) / 2),
    patrol: x.patrol,
    agencies: [...x.agencies],
  }));

  // Agencies in the order you reach them, with the miles of the leg each covers.
  const spans = new Map<number, [number, number][]>();
  for (const s of segs) for (const i of s.ag) if (agencyOn(m.agencies[i], m.now, "any")) (spans.get(i) ?? spans.set(i, []).get(i)!).push(clip(s));
  const agencies: LegAgency[] = [...spans]
    .map(([i, sp]) => {
      const ag: Agency = m.agencies[i];
      const u = union(sp);
      const rec = data.bySlug.get(ag.slug);
      return {
        name: ag.name,
        page: agencyPage(ctx, ag.slug),
        state: ag.st,
        level: ag.level === "c" ? ("county" as const) : ("town" as const),
        models: rec?.models ?? [],
        task_force: agencyOn(ag, m.now, "tf"),
        since: dayIso(ag.signed!),
        at_mi: mi(Math.min(...u.map(([p0, p1]) => dist(forward ? p0 : p1)))),
        miles: mi1(spanLen(u)),
      };
    })
    .filter((x) => x.miles >= 0.5)
    .sort((x, y) => x.at_mi - y.at_mi || y.miles - x.miles);

  const patrols = [...new Set(segs.map((s) => s.st))]
    .filter((st) => patrolOn(m.patrols[st], m.now))
    .map((st) => ({ state: st, name: m.patrols[st].name, page: agencyPage(ctx, m.patrols[st].slug), task_force_since: dayIso(m.patrols[st].day), miles: mi(spanLen(union(segs.filter((s) => s.st === st).map(clip)))) }))
    .sort((x, y) => (forward ? 1 : -1) * (r.states.indexOf(x.state) - r.states.indexOf(y.state)));

  const road = spanLen(union(segs.map(clip)));
  const tfLen = spanLen(union(segs.filter((s) => tf[s.i]).map(clip)));
  const anyLen = spanLen(union(segs.filter((s) => any[s.i]).map(clip)));
  const leg: Leg = {
    from: a.label,
    to: b.label,
    miles: mi(road),
    task_force: { miles: mi(tfLen), share: Math.round((tfLen / road) * 1000) / 1000 },
    any_agreement: { miles: mi(anyLen), share: Math.round((anyLen / road) * 1000) / 1000 },
    stretches,
    agencies,
    patrols,
  };
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const none = stretches.filter((x) => x.coverage === "none");
  const note =
    `${r.r} from ${leg.from} to ${leg.to}: ${leg.miles} mi, as of ${m.asOf}. ${leg.task_force.miles} mi (${pct(leg.task_force.share)}) run where state or local officers can make immigration arrests on patrol under a Task Force agreement; ${leg.any_agreement.miles} mi (${pct(leg.any_agreement.share)}) under an agreement of any type. ` +
    `leg.stretches and leg.agencies run in travel order; start_mi, end_mi and at_mi are miles from ${leg.from}. Walk the leg in that order and name every agency in leg.agencies, with its model: the other models (Jail Enforcement, Warrant Service Officer) work in jails, not on patrol, so say which is which. ` +
    `A city end is where the map labels it, so the ends are approximate; a state end takes in its whole stretch of the route.` +
    (none.length ? ` ${none.length === 1 ? "One stretch has" : `${none.length} stretches have`} no agreement at all; that is not the same as no immigration enforcement, since ICE itself works everywhere and anyone booked into a jail can come to its attention` : "");
  return { leg, note };
}
