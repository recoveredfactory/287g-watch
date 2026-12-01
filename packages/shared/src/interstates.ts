// The interstates explorer's data (/data/dist/interstates.json, built by packages/pipeline/build-interstates.ts)
// and every number it shows. Each view is
// recomputed here from agency dates, so the date, the agreement type and the level toggles stay exact.

export type Mode = "tf" | "any";
export type Levels = { p: boolean; c: boolean; t: boolean };
export type Focus = { kind: "nation" } | { kind: "state"; st: string } | { kind: "route"; ri: number };

// Bits per stretch of road: who covers it on a given date.
export const PATROL = 1;
export const COUNTY = 2;
export const TOWN = 4;
export const layerCount = (b: number) => (b & 1) + ((b >> 1) & 1) + ((b >> 2) & 1);

type RawSeg = [string, number, number, number[], number, number, number[]];
type RawRoute = {
  r: string;
  n: number;
  states: string[];
  len: number;
  pieces: [number, number][];
  cities: [number, string, number, number][];
  bbox: [number, number, number, number];
  segs: RawSeg[];
};
type RawDoc = {
  as_of: string;
  d0: string;
  now: number;
  q: number;
  agencies: [string, string, string, "c" | "t", number | null, number | null, number | null, number | null][];
  patrols: Record<string, [number, string, string, (number | null)?]>;
  // Built by packages/pipeline/build-interstates.ts on every site build (#404).
  meta?: { unmatched: number; roads_year: number; parents: string[] };
  state_boxes: Record<string, [number, number, number, number]>;
  routes: RawRoute[];
};

export type Agency = {
  name: string;
  slug: string;
  st: string;
  level: "c" | "t";
  signed: number | null;
  left: number | null;
  tf: number | null;
  officers: number | null;
};
export type Patrol = { day: number; name: string; slug: string; left: number | null };
export type Seg = {
  i: number;
  ri: number;
  st: string;
  len: number; // 100 m
  ag: number[];
  m0: number; // position along the route, 100 m
  m1: number;
  coords: [number, number][];
};
export type Route = {
  r: string;
  n: number;
  main: boolean;
  states: string[];
  len: number;
  pieces: [number, number][];
  cities: { m: number; name: string; rank: number }[];
  bbox: [number, number, number, number];
  segs: Seg[];
};
export type Model = {
  asOf: string;
  d0: string;
  now: number;
  agencies: Agency[];
  patrols: Record<string, Patrol>;
  meta: RawDoc["meta"] | null;
  stateBoxes: Record<string, [number, number, number, number]>;
  routes: Route[];
  segs: Seg[];
  // stretches each agency covers, for highlighting
  agencySegs: number[][];
  states: string[];
};

export type { RawDoc };

export function decode(raw: RawDoc): Model {
  const segs: Seg[] = [];
  const agencySegs: number[][] = raw.agencies.map(() => []);
  const routes = raw.routes.map((r, ri) => {
    const rs: Seg[] = r.segs.map(([st, len, , ag, m0, m1, xy]) => {
      const coords: [number, number][] = [];
      let x = 0;
      let y = 0;
      for (let k = 0; k < xy.length; k += 2) {
        x += xy[k];
        y += xy[k + 1];
        coords.push([x / raw.q, y / raw.q]);
      }
      const s: Seg = { i: segs.length, ri, st, len, ag, m0, m1, coords };
      for (const a of ag) agencySegs[a].push(s.i);
      segs.push(s);
      return s;
    });
    // Direction follows the route number and reads like a map, left to right and top to bottom: even-numbered
    // interstates run west to east (I-10 California to Florida), odd-numbered north to south (I-35 Minnesota
    // to Texas, I-95 Maine to Florida). Spurs and loops follow their parent's last two digits.
    const mean = (s: Seg, k: 0 | 1) => s.coords.reduce((t, c) => t + c[k], 0) / s.coords.length;
    const first = rs.reduce((a, b) => (b.m0 < a.m0 ? b : a));
    const last = rs.reduce((a, b) => (b.m1 > a.m1 ? b : a));
    const flip = northSouth(r.r) ? mean(first, 1) < mean(last, 1) : mean(first, 0) > mean(last, 0);
    if (flip) for (const s of rs) [s.m0, s.m1] = [r.len - s.m1, r.len - s.m0];
    return {
      r: r.r,
      n: r.n,
      main: r.n < 100,
      states: flip ? [...r.states].reverse() : r.states,
      len: r.len,
      pieces: flip ? r.pieces.map(([a, b]) => [r.len - b, r.len - a] as [number, number]).reverse() : r.pieces,
      cities: r.cities.map(([m, name, rank]) => ({ m: flip ? r.len - m : m, name, rank })),
      bbox: r.bbox,
      segs: rs,
    };
  });
  const states = [...new Set(segs.map((s) => s.st))].sort();
  return {
    asOf: raw.as_of,
    d0: raw.d0,
    // Day n is the end of that date, so "now" is the as-of date itself, as everywhere else on the site.
    now: daysBetween(raw.d0, raw.as_of),
    agencies: raw.agencies.map(([name, slug, st, level, signed, left, tf, officers]) => ({
      name, slug, st, level, signed, left, tf, officers,
    })),
    patrols: Object.fromEntries(Object.entries(raw.patrols).map(([st, [day, name, slug, left]]) => [st, { day, name, slug, left: left ?? null }])),
    meta: raw.meta ?? null,
    stateBoxes: raw.state_boxes,
    routes,
    segs,
    agencySegs,
    states,
  };
}

// Day n is the end of date d0 + n. An agreement counts from its signing date through the day before it
// left ICE's list (the post's rule, counted at the end of each day). Day -1 is the start of 2025.
export const startDay = (a: Agency, mode: Mode) => (mode === "tf" ? a.tf : a.signed);
export const agencyOn = (a: Agency, day: number, mode: Mode) => {
  const s = startDay(a, mode);
  return s !== null && s <= day && (a.left === null || a.left > day);
};
export const patrolOn = (p: Patrol | undefined, day: number) => !!p && p.day <= day && (p.left === null || p.left > day);

export function segBits(m: Model, day: number, mode: Mode, lv: Levels): Uint8Array {
  const on = new Uint8Array(m.agencies.length);
  m.agencies.forEach((a, i) => {
    if (agencyOn(a, day, mode)) on[i] = a.level === "c" ? COUNTY : TOWN;
  });
  const mask = (lv.p ? PATROL : 0) | (lv.c ? COUNTY : 0) | (lv.t ? TOWN : 0);
  const out = new Uint8Array(m.segs.length);
  for (const s of m.segs) {
    let b = patrolOn(m.patrols[s.st], day) ? PATROL : 0;
    for (const a of s.ag) b |= on[a];
    out[s.i] = b & mask;
  }
  return out;
}

// The lede's numbers: Task Force agreements, every level, the lower 48, on the as-of date. The page's
// copy and the social card both read these, so neither drifts when the data is rebuilt.
export type Summary = {
  asOf: string;
  share: number;
  patrolStates: number;
  unmatched: number | null;
  roadsYear: number | null;
  parents: string[];
};
export function summarize(m: Model): Summary {
  const bits = segBits(m, m.now, "tf", { p: true, c: true, t: true });
  return {
    asOf: m.asOf,
    share: share(m, bits, () => true),
    patrolStates: Object.values(m.patrols).filter((p) => patrolOn(p, m.now)).length,
    unmatched: m.meta?.unmatched ?? null,
    roadsYear: m.meta?.roads_year ?? null,
    parents: m.meta?.parents ?? [],
  };
}

// Each state's shares now, for its state page (#399): Task Force counting the patrol, the headline view, and local
// agencies with any agreement, the post's view for states. `patrol` names the patrol when its agreement counts.
export type StateShare = { tf: number; local: number; patrol: string | null };
export function stateShares(m: Model): Record<string, StateShare> {
  const tf = segBits(m, m.now, "tf", { p: true, c: true, t: true });
  const local = segBits(m, m.now, "any", { p: false, c: true, t: true });
  const sums: Record<string, [number, number, number]> = {};
  for (const s of m.segs) {
    const t = (sums[s.st] ??= [0, 0, 0]);
    t[0] += s.len;
    if (tf[s.i]) t[1] += s.len;
    if (local[s.i]) t[2] += s.len;
  }
  return Object.fromEntries(
    Object.entries(sums).map(([st, [tot, a, b]]) => {
      const p = m.patrols[st];
      return [st, { tf: (100 * a) / tot, local: (100 * b) / tot, patrol: patrolOn(p, m.now) ? p.name : null }];
    }),
  );
}

export const inFocus = (m: Model, f: Focus) =>
  f.kind === "nation" ? () => true : f.kind === "state" ? (s: Seg) => s.st === f.st : (s: Seg) => s.ri === f.ri;

export function share(m: Model, bits: Uint8Array, keep: (s: Seg) => boolean) {
  let tot = 0;
  let cov = 0;
  for (const s of m.segs) {
    if (!keep(s)) continue;
    tot += s.len;
    if (bits[s.i]) cov += s.len;
  }
  return tot ? (100 * cov) / tot : 0;
}

// Union of [a, b] spans, sorted.
export function union(spans: [number, number][]) {
  const s = [...spans].sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const [a, b] of s) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}
export const spanLen = (spans: [number, number][]) => spans.reduce((t, [a, b]) => t + b - a, 0);
const clip = (spans: [number, number][], lo: number, hi: number) =>
  spans.map(([a, b]) => [Math.max(a, lo), Math.min(b, hi)] as [number, number]).filter(([a, b]) => b > a);

// Strip spans for one route: where each level covers it, and where anything does.
export function routeSpans(r: Route, bits: Uint8Array) {
  const pick = (bit: number) => union(r.segs.filter((s) => bits[s.i] & bit).map((s) => [s.m0, s.m1]));
  return {
    p: pick(PATROL),
    c: pick(COUNTY),
    t: pick(TOWN),
    any: pick(PATROL | COUNTY | TOWN),
    road: union(r.segs.map((s) => [s.m0, s.m1])),
  };
}

// Longest stretch along the route with coverage the whole way (gaps under a kilometer are seams, not breaks).
export function longestRun(r: Route, bits: Uint8Array, lo = 0, hi = Infinity) {
  const covered = clip(union(r.segs.filter((s) => bits[s.i]).map((s) => [s.m0, s.m1 + 10])), lo, hi);
  let best = 0;
  let at: [number, number] | null = null;
  for (const [a, b] of covered) {
    const len = Math.max(0, b - a - 10);
    if (len > best) {
      best = len;
      at = [a, b - 10];
    }
  }
  return { len: best, at };
}

export const km100ToMi = (v: number) => v / 10 / 1.609344;
// A route's length in 100 m, without the gaps the strip leaves between its separate pieces (GAP in geo/interstates_geometry.py).
export const routeLength = (r: { len: number; pieces: unknown[] }) => r.len - (r.pieces.length - 1) * 400;

// Who covers a route (or a section of it): each agency with the miles of route it covers there.
export type Coverer = { kind: "patrol"; st: string; p: Patrol; mi: number } | { kind: "agency"; idx: number; a: Agency; mi: number };
export function coverers(m: Model, r: Route, bits: Uint8Array, day: number, mode: Mode, lv: Levels, lo = 0, hi = Infinity) {
  const byAgency = new Map<number, [number, number][]>();
  const byPatrol = new Map<string, [number, number][]>();
  for (const s of r.segs) {
    if (s.m1 < lo || s.m0 > hi) continue;
    if (lv.p && bits[s.i] & PATROL) (byPatrol.get(s.st) ?? byPatrol.set(s.st, []).get(s.st)!).push([s.m0, s.m1]);
    for (const a of s.ag) {
      const ag = m.agencies[a];
      if (!(ag.level === "c" ? lv.c : lv.t) || !agencyOn(ag, day, mode)) continue;
      (byAgency.get(a) ?? byAgency.set(a, []).get(a)!).push([s.m0, s.m1]);
    }
  }
  const mi = (spans: [number, number][]) => km100ToMi(spanLen(clip(union(spans), lo, hi)));
  const out: Coverer[] = [];
  for (const [st, sp] of byPatrol) out.push({ kind: "patrol", st, p: m.patrols[st], mi: mi(sp) });
  for (const [idx, sp] of byAgency) out.push({ kind: "agency", idx, a: m.agencies[idx], mi: mi(sp) });
  return out.sort((x, y) => y.mi - x.mi);
}

// Per state along a route, in route order: length and the share each level covers.
export function routeStates(r: Route, bits: Uint8Array) {
  const acc = new Map<string, { road: [number, number][]; p: [number, number][]; c: [number, number][]; t: [number, number][]; any: [number, number][] }>();
  for (const s of r.segs) {
    const a = acc.get(s.st) ?? acc.set(s.st, { road: [], p: [], c: [], t: [], any: [] }).get(s.st)!;
    const sp: [number, number] = [s.m0, s.m1];
    a.road.push(sp);
    if (bits[s.i]) a.any.push(sp);
    if (bits[s.i] & PATROL) a.p.push(sp);
    if (bits[s.i] & COUNTY) a.c.push(sp);
    if (bits[s.i] & TOWN) a.t.push(sp);
  }
  return r.states
    .filter((st) => acc.has(st))
    .map((st) => {
      const a = acc.get(st)!;
      const road = spanLen(union(a.road)) || 1;
      const f = (x: [number, number][]) => (100 * spanLen(union(x))) / road;
      return { st, mi: km100ToMi(road), any: f(a.any), p: f(a.p), c: f(a.c), t: f(a.t) };
    });
}

// The stretch nearest a point, for "near me". Distances in km on a local flat projection.
export function nearest(m: Model, lon: number, lat: number, keep: (s: Seg) => boolean = () => true) {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
  const ky = 110.57;
  let best = Infinity;
  let seg = -1;
  let pt: [number, number] = [lon, lat];
  for (const s of m.segs) {
    if (!keep(s)) continue;
    const c = s.coords;
    for (let k = 0; k < c.length - 1; k++) {
      const ax = (c[k][0] - lon) * kx, ay = (c[k][1] - lat) * ky;
      const bx = (c[k + 1][0] - lon) * kx, by = (c[k + 1][1] - lat) * ky;
      const dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      const px = ax + t * dx, py = ay + t * dy;
      const d = Math.hypot(px, py);
      if (d < best) {
        best = d;
        seg = s.i;
        pt = [lon + px / kx, lat + py / ky];
      }
    }
  }
  return { seg, km: best, pt };
}

// Share of the interstate miles within `km` of a point that are covered (by segment vertices, which are dense).
export function shareNear(m: Model, bits: Uint8Array, lon: number, lat: number, km: number) {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
  let tot = 0;
  let cov = 0;
  for (const s of m.segs) {
    let inside = 0;
    for (const [x, y] of s.coords) if (Math.hypot((x - lon) * kx, (y - lat) * 110.57) <= km) inside++;
    if (!inside) continue;
    const w = (s.len * inside) / s.coords.length;
    tot += w;
    if (bits[s.i]) cov += w;
  }
  return tot ? { share: (100 * cov) / tot, mi: km100ToMi(tot) } : null;
}

export function segsBbox(m: Model, idx: Iterable<number>): [number, number, number, number] | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const i of idx) {
    for (const [x, y] of m.segs[i].coords) {
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  }
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}

export const dayToDate = (m: Model, d: number) => new Date(Date.parse(m.d0 + "T00:00:00Z") + d * 86400000);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
// NaN for a date that doesn't exist (2025-13-01), so callers can drop it.
export const dateToDay = (m: Model, iso: string) => daysBetween(m.d0, iso);
// I-35, I-35E, I-69C and I-295 (parent 95) run north-south; I-10, I-2 and I-405 run east-west.
export const northSouth = (r: string) => {
  const n = Number(r.match(/\d+/)?.[0] ?? 0) % 100;
  return n % 2 === 1;
};
