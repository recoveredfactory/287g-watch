import { coverers, dayToDate, km100ToMi, longestRun, routeLength, routeStates, segBits, share, spanLen, stateShares, summarize, union, type Levels, type Model, type Route, type StateShare } from "shared/interstates";
import { DataError } from "../errors.ts";
import { clampLimit, page, ToolError, type Source } from "../envelope.ts";
import { agencyPage, rosterSource, siteSource, type McpData, type ToolContext, type ToolDef } from "../types.ts";
import { defined, type Next } from "./next.ts";
import { legAnswer, type Leg } from "./interstate_leg.ts";

// The explorer's two views on its as-of date. task_force is its headline: Task Force agreements at every level,
// the state patrol included. local_any is the state pages' second figure and the post's view of a state: county
// and town agencies with an agreement of any type.
const ALL: Levels = { p: true, c: true, t: true };
const LOCAL: Levels = { p: false, c: true, t: true };

type Derived = {
  tf: Uint8Array;
  local: Uint8Array;
  states: Record<string, StateShare>;
  national: { tf: number; local: number; miles: number; patrolStates: number };
  // Interstate miles in each state, measured along each route, spurs and loops included.
  miles: Record<string, number>;
};
const derived = new WeakMap<Model, Derived>();

export function interstateFigures(m: Model): Derived {
  let d = derived.get(m);
  if (d) return d;
  const local = segBits(m, m.now, "any", LOCAL);
  const miles: Record<string, number> = {};
  for (const r of m.routes) {
    const spans: Record<string, [number, number][]> = {};
    for (const s of r.segs) (spans[s.st] ??= []).push([s.m0, s.m1]);
    for (const [st, sp] of Object.entries(spans)) miles[st] = (miles[st] ?? 0) + km100ToMi(spanLen(union(sp)));
  }
  const summary = summarize(m);
  d = {
    tf: segBits(m, m.now, "tf", ALL),
    local,
    states: stateShares(m),
    national: { tf: summary.share, local: share(m, local, () => true), miles: Object.values(miles).reduce((a, b) => a + b, 0), patrolStates: summary.patrolStates },
    miles,
  };
  derived.set(m, d);
  return d;
}

// The model's shares are percents; answers give fractions of 1, like every other share here.
export const frac = (pct: number) => Math.round(pct * 10) / 1000;
const pctText = (pct: number) => `${pct.toFixed(1)}%`;
const day = (m: Model, d: number) => dayToDate(m, d).toISOString().slice(0, 10);

export const explorerPage = (ctx: ToolContext, query: string) => `${ctx.origin}/en/interstates${query ? `?${query}` : ""}`;

export function interstateSources(data: McpData, ctx: ToolContext, query: string): Source[] {
  const roads = data.provenance.datasets.interstates?.sources.find((s) => s.id === "census_roads");
  return [
    { title: "287(g) Watch: 287(g) on the interstates", url: explorerPage(ctx, query), publisher: siteSource(ctx).publisher },
    rosterSource(data.provenance),
    ...(roads ? [{ title: roads.title, url: roads.url, publisher: roads.publisher }] : []),
  ];
}

// The explorer's own caveats ("How we counted"), carried with every interstate figure.
export function interstateNotes(m: Model): string[] {
  const roads = m.meta?.roads_year;
  return [
    `These are 287(g) Watch's figures, not ICE's: every local agency on ICE's list as of ${m.asOf}, matched to its county or town boundary and laid over the interstates of the lower 48${roads ? ` as the Census Bureau's ${roads} TIGER/Line primary roads draw them` : ""}. A stretch counts as covered when it lies inside the boundary of an agency whose agreement was in effect on that date; a state patrol's agreement covers its state's whole interstate network. task_force counts Task Force agreements, under which officers can question people about their immigration status and arrest them on patrol, at every level, state patrol included; local_any counts county and town agencies with an agreement of any type, state patrol left out`,
    "Matching isn't perfect: a town's police department is placed by the town in its name and every other local agency by the county ICE lists for it, so where ICE's labels are off an agency can land in the wrong county or town, or in none. Census boundaries aren't jurisdictions: a department may patrol past its town's limits or serve a neighbor by contract, and a sheriff may patrol less of a county whose towns have their own police",
    `Not counted: state agencies other than the patrols, and ${m.meta?.unmatched ?? "the"} local agencies on the list, like jails and task forces, that match no county or town boundary, so the figures err low. They show where officers have the authority, not how it is used: no national data says how many officers along these roads are trained or how many traffic stops end in an immigration arrest`,
    "Shares are of interstate length, in which TIGER draws a divided highway once for each direction; miles are measured along each route. Shares are fractions of 1; the explorer shows them as whole percents",
  ];
}

const PARENT_NOTE = (names: string[]) =>
  `${names.join(" and ")} ${names.length === 1 ? "holds its" : "hold their"} agreement through a parent department; 287(g) Watch confirmed from the agreement or official statements that troopers are covered`;

export function parentNote(m: Model, states: string[]): string | undefined {
  const names = states.filter((st) => m.meta?.parents.includes(st) && m.patrols[st]).map((st) => m.patrols[st].name);
  return names.length ? PARENT_NOTE(names) : undefined;
}

export function routeLabel(input: string): string | null {
  const hit = /^\s*(?:interstate|ih|i)?[\s-]*(\d{1,3}[a-z]?)\s*$/i.exec(input);
  return hit ? `I-${hit[1].toUpperCase()}` : null;
}

export async function loadInterstates(data: McpData): Promise<Model> {
  if (!data.interstates) throw new ToolError("Interstate coverage is not part of this build of the data; the roster tools are unaffected");
  try {
    return (await data.interstates()).model;
  } catch (e) {
    if (e instanceof DataError) throw new ToolError(`The interstates file could not be fetched (${e.message}); try again shortly`);
    throw e;
  }
}

export type InterstateArgs = { route?: string; from?: string; to?: string; state?: string; sort?: "covered" | "miles"; limit?: number; cursor?: string };

type Share2 = { share: number; national: number; longest_stretch_mi: number };
export type RouteAnswer = {
  route: string;
  page: string;
  miles: number;
  // In route order: west to east for even numbers, north to south for odd ones.
  states: string[];
  task_force: Share2;
  local_any: Share2;
  by_state: { state: string; name: string; miles: number; task_force: number; local_any: number; patrol?: string }[];
  // In route order, like by_state.
  patrols: { state: string; name: string; page: string; task_force_since: string; miles: number }[];
  // Local agencies whose Task Force agreement covers the route, most miles first.
  agencies: { name: string; page: string; state: string; level: "county" | "town"; task_force_since: string; miles: number }[];
  agencies_total: number;
  // With from and to: that stretch of the route, walked in travel order (#493).
  leg?: Leg;
};
export type RouteRow = { route: string; page: string; miles: number; task_force: number; local_any: number; states: string[] };
// totals: every interstate mile in the lower 48, or in the state when one is given.
export type RouteList = { state?: string; sort: "covered" | "miles"; totals: { task_force: number; local_any: number; miles: number }; routes: RouteRow[] };

const MAX_AGENCIES = 20;
// The explorer leaves out coverers with less than half a mile of the route: the slivers boundary edges produce.
const MIN_MI = 0.5;

function routeAnswer(m: Model, ri: number, data: McpData, ctx: ToolContext) {
  const r = m.routes[ri];
  const f = interstateFigures(m);
  const onRoute = (s: { ri: number }) => s.ri === ri;
  const tfStates = routeStates(r, f.tf);
  const localStates = new Map(routeStates(r, f.local).map((x) => [x.st, x.any]));
  const who = coverers(m, r, f.tf, m.now, "tf", ALL).filter((c) => c.mi >= MIN_MI);
  const patrols = who
    .flatMap((c) => (c.kind === "patrol" ? [{ state: c.st, name: c.p.name, page: agencyPage(ctx, c.p.slug), task_force_since: day(m, c.p.day), miles: Math.round(c.mi) }] : []))
    .sort((a, b) => r.states.indexOf(a.state) - r.states.indexOf(b.state));
  const local = who.flatMap((c) => (c.kind === "agency" && c.a.tf !== null ? [{ name: c.a.name, slug: c.a.slug, page: agencyPage(ctx, c.a.slug), state: c.a.st, level: c.a.level === "c" ? ("county" as const) : ("town" as const), task_force_since: day(m, c.a.tf), miles: Math.round(c.mi) }] : []));
  const answer: RouteAnswer = {
    route: r.r,
    page: explorerPage(ctx, `interstate=${r.r}`),
    miles: Math.round(km100ToMi(routeLength(r))),
    states: r.states,
    task_force: { share: frac(share(m, f.tf, onRoute)), national: frac(f.national.tf), longest_stretch_mi: Math.round(km100ToMi(longestRun(r, f.tf).len)) },
    local_any: { share: frac(share(m, f.local, onRoute)), national: frac(f.national.local), longest_stretch_mi: Math.round(km100ToMi(longestRun(r, f.local).len)) },
    by_state: tfStates.map((x) => ({ state: x.st, name: data.stateNames[x.st] ?? x.st, miles: Math.round(x.mi), task_force: frac(x.any), local_any: frac(localStates.get(x.st) ?? 0), patrol: f.states[x.st]?.patrol ?? undefined })),
    patrols,
    agencies: local.slice(0, MAX_AGENCIES).map(({ slug: _, ...a }) => a),
    agencies_total: local.length,
  };
  const notes = [
    `${pctText(share(m, f.tf, onRoute))} of ${r.r}'s length runs where state or local officers can make immigration arrests on patrol through a 287(g) Task Force agreement, against ${pctText(f.national.tf)} of the interstates in the lower 48, as of ${m.asOf}. Its longest covered stretch without a break (gaps under a kilometer are seams) is ${answer.task_force.longest_stretch_mi.toLocaleString("en-US")} mi; counting only county and town agencies with any agreement, it is ${answer.local_any.longest_stretch_mi.toLocaleString("en-US")} mi`,
    "by_state shares and every miles figure are measured along the route; task_force.share and local_any.share are of its length, both directions of a divided highway counted, as on the explorer. agencies lists Task Force agreements only, as the explorer does by default",
    ...interstateNotes(m),
  ];
  const parents = parentNote(m, patrols.map((p) => p.state));
  if (parents) notes.push(parents);
  if (local.length > MAX_AGENCIES) notes.push(`agencies lists the ${MAX_AGENCIES} local agencies covering the most miles of ${r.r}, of ${local.length}; the explorer page lists them all`);
  const longest = [...tfStates].sort((a, b) => b.mi - a.mi)[0];
  const top = local[0];
  const next: Next[] = defined(
    top ? { tool: "get_agency", args: { slug: top.slug }, why: `${top.name} covers ${top.miles} mi of ${r.r}, more than any other local agency` } : undefined,
    longest && data.active.some((a) => a.state === longest.st) ? { tool: "get_state_summary", args: { abbr: longest.st }, why: `${r.r} runs ${Math.round(longest.mi)} mi in ${data.stateNames[longest.st] ?? longest.st}, more than in any other state` } : undefined,
  );
  return { answer, notes, next };
}

export const getInterstate: ToolDef<InterstateArgs, RouteAnswer | RouteList> = {
  name: "get_interstate",
  title: "Interstate coverage by route",
  description:
    "How much of an interstate runs where officers can make immigration arrests on patrol under a 287(g) Task Force agreement, from the site's interstates explorer (lower 48). For one route (I-40): its miles, the covered shares (task_force, state patrols included; local_any, county and town agencies with any agreement) beside the national figures, the longest covered stretch, each state, and the agencies covering it. With route plus from and to (a trip: I-35 from Wichita to Iowa): that leg in travel order, every agency with an agreement along it and its model, and each stretch's coverage. Without route: routes ranked by share or miles. These show authority, not enforcement; notes carry the caveats.",
  inputSchema: {
    type: "object",
    properties: {
      route: { type: "string", description: "One interstate: I-40, I 40, Interstate 40 or 40. Omit to list routes" },
      from: { type: "string", description: "With route and to: where the trip starts, a city the map labels on the route (Wichita) or a state along it (KS or Kansas, meaning its whole stretch)" },
      to: { type: "string", description: "With route and from: where the trip ends, a city on the route or a state along it" },
      state: { type: "string", description: "When listing: only the miles in this state, two-letter code" },
      sort: { type: "string", enum: ["covered", "miles"], description: "When listing: covered (Task Force share, the default) or miles" },
      limit: { type: "integer", minimum: 1, description: "Routes per page when listing, default 25, at most 100" },
      cursor: { type: "string", description: "next_cursor from the previous page of the same list" },
    },
    additionalProperties: false,
  },
  async run(args, data, ctx) {
    const m = await loadInterstates(data);
    const as_of = { interstates: m.asOf };
    if (args.route !== undefined) {
      const label = routeLabel(String(args.route));
      const ri = label ? m.routes.findIndex((r) => r.r === label) : -1;
      if (ri < 0) throw new ToolError(`${label ?? JSON.stringify(args.route)} is not an interstate on the map, which covers the lower 48; call get_interstate without route to list them`);
      const { answer, notes, next } = routeAnswer(m, ri, data, ctx);
      if (args.state) notes.unshift(`state applies to a list of routes; by_state has each state along ${answer.route}`);
      if ((args.from === undefined) !== (args.to === undefined)) throw new ToolError(`Give both from and to for a leg of ${answer.route}, or neither for the whole route`);
      if (args.from !== undefined && args.to !== undefined) {
        const { leg, note } = legAnswer(m, m.routes[ri], String(args.from), String(args.to), data, ctx, (d) => day(m, d));
        answer.leg = leg;
        notes.unshift(note, "The figures outside leg (miles, task_force, local_any, by_state, agencies) are the whole route's; agencies there is Task Force only. Lead with leg");
        // The whole route's follow-ups give way to the leg's: its first local Task Force agreement and the state it runs longest in.
        const firstTf = leg.agencies.find((x) => x.task_force);
        const byState = new Map<string, number>();
        for (const x of leg.stretches) byState.set(x.state, (byState.get(x.state) ?? 0) + x.miles);
        const longest = [...byState].sort((x, y) => y[1] - x[1])[0];
        next.splice(
          0,
          next.length,
          ...defined(
            firstTf ? { tool: "get_agency", args: { slug: firstTf.page.split("/").pop()! }, why: `${firstTf.name}, ${firstTf.at_mi} mi from ${leg.from}, is the first local Task Force agreement on the leg` } : undefined,
            longest && data.active.some((x) => x.state === longest[0]) ? { tool: "get_state_summary", args: { abbr: longest[0] }, why: `The leg runs ${longest[1]} mi in ${data.stateNames[longest[0]] ?? longest[0]}, more than in any other state` } : undefined,
          ),
        );
      }
      return { data: answer, as_of, sources: interstateSources(data, ctx, `interstate=${answer.route}`), notes, next };
    }

    const notes: string[] = [];
    const limit = clampLimit(args.limit, 25, 100, notes);
    const sort = args.sort ?? "covered";
    if (sort !== "covered" && sort !== "miles") throw new ToolError("sort must be covered or miles");
    const st = args.state?.toUpperCase();
    if (st && !data.stateNames[st]) throw new ToolError(`state must be a two-letter code; ${args.state} is not one`);
    if (st && !m.states.includes(st)) throw new ToolError(`No interstate in ${data.stateNames[st]} is on the map, which covers the lower 48 states and the District of Columbia`);
    const f = interstateFigures(m);
    // The explorer's table: the main routes, each over its miles in the state when one is picked.
    // Ranked on the unrounded figures, ties by route number, as the explorer's table sorts.
    const rows: (RouteRow & { n: number; key: number })[] = m.routes.flatMap((r: Route) => {
      const segs = st ? r.segs.filter((s) => s.st === st) : r.segs;
      if (!segs.length || !r.main) return [];
      const tot = segs.reduce((t, s) => t + s.len, 0);
      const cov = (bits: Uint8Array) => (100 * segs.reduce((t, s) => t + (bits[s.i] ? s.len : 0), 0)) / tot;
      const len = st ? spanLen(union(segs.map((s) => [s.m0, s.m1]))) : routeLength(r);
      const tf = cov(f.tf);
      return [{ route: r.r, n: r.n, key: sort === "miles" ? len : tf, page: explorerPage(ctx, `interstate=${r.r}`), miles: Math.round(km100ToMi(len)), task_force: frac(tf), local_any: frac(cov(f.local)), states: r.states }];
    });
    rows.sort((a, b) => b.key - a.key || a.n - b.n);
    const all = rows.map(({ n: _n, key: _key, ...r }) => r);
    const { rows: pageRows, next_cursor } = page(all, limit, args.cursor, args as Record<string, unknown>, data.provenance.built);
    const where = st ? data.stateNames[st] : "the lower 48";
    const totals = st
      ? { task_force: frac(f.states[st].tf), local_any: frac(f.states[st].local), miles: Math.round(f.miles[st]) }
      : { task_force: frac(f.national.tf), local_any: frac(f.national.local), miles: Math.round(f.national.miles) };
    notes.unshift(
      `${all.length} interstates in ${where}, ranked by ${sort === "miles" ? "miles" : "Task Force share"}; ${pageRows.length} on this page. Across ${st ? `${where}'s` : "all"} ${totals.miles.toLocaleString("en-US")} interstate miles, spurs and loops included, ${pctText(st ? f.states[st].tf : f.national.tf)} run where state or local officers can make immigration arrests on patrol through a 287(g) Task Force agreement${st ? "; get_state_summary sets the state's figures against the lower 48" : ""}. Rows are the main (one- and two-digit) routes, as in the explorer's table${st ? `, each measured over its miles in ${where}` : ""}`,
    );
    notes.push(...interstateNotes(m));
    const top = all[0];
    const next = defined(top ? { tool: "get_interstate", args: { route: top.route }, why: `${top.route}: ${top.miles.toLocaleString("en-US")} mi${st ? ` in ${where}` : ""}, ${pctText(top.task_force * 100)} under Task Force coverage, state by state with the agencies along it` } : undefined);
    return {
      data: { state: st, sort, totals, routes: pageRows },
      as_of,
      sources: interstateSources(data, ctx, st ? `state=${st}` : ""),
      notes,
      next,
      total: all.length,
      next_cursor,
    };
  },
};
