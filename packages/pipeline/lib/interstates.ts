// /interstates data (#397, #404): ICE's list joined to the interstate geometry, on every data refresh.
//
// data/interstates_geometry.json (geo/interstates_geometry.py, rebuilt only when the Census files change) cuts every
// interstate in the lower 48 into segments keyed by the county, place and county subdivision that hold them. Here
// each local agency is placed in its unit by its gazetteer point (the dot ingest.ts geocodes it to), each segment
// gets the agencies whose unit holds it, neighbouring segments with the same agencies merge, and the state patrols
// come from data/interstates_patrols.yaml. The output is the page's static/data/dist/interstates.json.

export type GeoUnit = [kind: "c" | "p" | "s", geoid: string, lat: number, lng: number];
export type GeoSeg = [st: string, lenM: number, line: number, units: number[], m0M: number, m1M: number, coords: number[]];
export type GeoRoute = {
  r: string;
  n: number;
  states: string[];
  len: number;
  pieces: [number, number][];
  cities: [number, string, number, number][];
  bbox: [number, number, number, number];
  segs: GeoSeg[];
};
export type Geometry = {
  v: number;
  sources: { roads_year: number };
  q: number;
  units: GeoUnit[];
  county_points: [number, number][];
  state_boxes: Record<string, [number, number, number, number]>;
  routes: GeoRoute[];
};

// What the step needs from an agency record (agency_index.json or terminated_agencies.json).
export type InAgency = {
  slug: string;
  name: string;
  state: string;
  agency_type: string | null;
  models: string[];
  signed_date: string | null;
  model_signed?: Record<string, string>;
  terminated_date: string | null;
  snapshot_date?: string | null;
  lat: number | null;
  lng: number | null;
  officers: number | null;
};

export type PatrolEntry = { slug: string; name: string; signed: string; parent?: boolean };
export type Patrols = { patrols: Record<string, PatrolEntry>; not_patrols?: Record<string, string> };

export const D0 = "2025-01-01";
const TF = "Task Force Model";
const day = (iso: string | null | undefined) =>
  iso ? Math.round((Date.parse(iso + "T00:00:00Z") - Date.parse(D0 + "T00:00:00Z")) / 86400000) : null;
const pointKey = (lat: number, lng: number) => `${lat},${lng}`;

// Local agencies only: "State Agency" rows are statewide and counted, if at all, as patrols.
const kindOf = (t: string | null) => {
  const s = (t ?? "").toLowerCase();
  return s.startsWith("mun") ? "muni" : s.startsWith("state") ? "state" : "county";
};

function decodeCoords(c: number[]): [number, number][] {
  const out: [number, number][] = [[c[0], c[1]]];
  for (let i = 2; i < c.length; i += 2) {
    const [x, y] = out[out.length - 1];
    out.push([x + c[i], y + c[i + 1]]);
  }
  return out;
}
function encodeCoords(pts: [number, number][]): number[] {
  const out = [pts[0][0], pts[0][1]];
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0];
    const dy = pts[i][1] - pts[i - 1][1];
    if (dx || dy) out.push(dx, dy);
  }
  return out;
}

export type BuildResult = {
  doc: Record<string, unknown>;
  warnings: string[];
  notes: string[];
};

export function buildInterstates(geo: Geometry, all: InAgency[], cfg: Patrols, asOf: string): BuildResult {
  const warnings: string[] = [];
  const notes: string[] = [];
  if (!all.some((a) => a.model_signed && Object.keys(a.model_signed).length))
    warnings.push("no agency carries model_signed (an older ingest?); Task Force dates fall back to each agency's first signing");
  const unitAt = new Map<string, number>();
  geo.units.forEach(([, , lat, lng], i) => unitAt.set(pointKey(lat, lng), i));
  const countyAt = new Set(geo.county_points.map(([lat, lng]) => pointKey(lat, lng)));
  const asOfDay = day(asOf)!;

  // Each local agency in its unit. A town's police department that only geocoded to its county's centroid has no
  // town boundary to cover, so it doesn't count (the post's rule).
  const byUnit = new Map<number, number[]>();
  const agencies: InAgency[] = [];
  let unmatched = 0;
  const level: ("c" | "t")[] = [];
  for (const a of all) {
    const kind = kindOf(a.agency_type);
    if (kind === "state") continue;
    const onList = a.terminated_date === null || a.terminated_date > asOf;
    const key = a.lat !== null && a.lng !== null ? pointKey(a.lat, a.lng) : null;
    const placed = key !== null && !(kind === "muni" && countyAt.has(key));
    if (!placed) {
      if (onList) unmatched++;
      continue;
    }
    const u = unitAt.get(key!);
    if (u === undefined) continue; // its county or town has no interstate
    const k = agencies.push(a) - 1;
    level[k] = geo.units[u][0] === "c" ? "c" : "t";
    byUnit.set(u, [...(byUnit.get(u) ?? []), k]);
  }

  // Segments: the agencies whose unit holds them, then neighbours on the same line with the same agencies merge.
  const used = new Map<number, number>();
  const idx = (k: number) => {
    if (!used.has(k)) used.set(k, used.size);
    return used.get(k)!;
  };
  const routes = geo.routes.map((r) => {
    type Run = { st: string; lenM: number; line: number; ag: number[]; key: string; m0: number; m1: number; pts: [number, number][] };
    const runs: Run[] = [];
    for (const [st, lenM, line, units, m0, m1, coords] of r.segs) {
      const ag = [...new Set(units.flatMap((u) => byUnit.get(u) ?? []))].sort((x, y) => x - y);
      const key = `${st}|${ag.join(",")}`;
      const pts = decodeCoords(coords);
      const prev = runs[runs.length - 1];
      if (prev && prev.line === line && prev.key === key) {
        prev.lenM += lenM;
        prev.m0 = Math.min(prev.m0, m0);
        prev.m1 = Math.max(prev.m1, m1);
        const [lx, ly] = prev.pts[prev.pts.length - 1];
        prev.pts.push(...(pts[0][0] === lx && pts[0][1] === ly ? pts.slice(1) : pts));
      } else runs.push({ st, lenM, line, ag, key, m0, m1, pts });
    }
    return {
      r: r.r,
      n: r.n,
      states: r.states,
      len: r.len,
      pieces: r.pieces,
      cities: r.cities,
      bbox: r.bbox,
      segs: runs.map((s) => [
        s.st,
        Math.round(s.lenM / 100),
        s.line,
        s.ag.map(idx),
        Math.round(s.m0 / 100),
        Math.round(s.m1 / 100),
        encodeCoords(s.pts),
      ]),
    };
  });

  const out: unknown[] = new Array(used.size);
  for (const [k, i] of used) {
    const a = agencies[k];
    const signed = day(a.signed_date);
    let tf: number | null = null;
    if (a.models.includes(TF)) {
      tf = day(a.model_signed?.[TF]);
      if (tf === null) tf = signed !== null && signed >= 0 ? signed : null;
    }
    out[i] = [a.name, a.slug, a.state, level[k], signed, day(a.terminated_date), tf, a.officers];
  }

  // State patrols: the verified list, with the roster's departure date.
  const bySlug = new Map(all.map((a) => [a.slug, a]));
  const patrols: Record<string, [number, string, string, number | null]> = {};
  for (const [st, p] of Object.entries(cfg.patrols)) {
    const rec = bySlug.get(p.slug);
    if (!rec) {
      warnings.push(`patrol ${st}: ${p.slug} is not on the roster or the terminated list; check the slug`);
    } else {
      const rosterTf = rec.model_signed?.[TF] ?? null;
      if (rosterTf && rosterTf !== p.signed) notes.push(`patrol ${st}: verified ${p.signed}, roster's Task Force date ${rosterTf}`);
      if (!rec.models.includes(TF)) warnings.push(`patrol ${st}: ${p.slug} no longer lists a Task Force agreement`);
    }
    patrols[st] = [day(p.signed)!, p.name, p.slug, day(rec?.terminated_date ?? null)];
  }
  const listed = new Set([...Object.values(cfg.patrols).map((p) => p.slug), ...Object.keys(cfg.not_patrols ?? {})]);
  const PATROLISH = /state police|highway patrol|state patrol|troopers?|public safety|safety and homeland security/i;
  for (const a of all) {
    if (kindOf(a.agency_type) !== "state" || !a.models.includes(TF) || listed.has(a.slug)) continue;
    if (!geo.state_boxes[a.state]) continue; // outside the lower 48
    if (a.terminated_date && a.terminated_date <= asOf) continue;
    if (PATROLISH.test(a.name))
      warnings.push(`state agency with a Task Force agreement, not in interstates_patrols.yaml: ${a.slug} (${a.signed_date}). Check whether its officers patrol interstates, then list it.`);
  }

  const doc = {
    v: 1,
    as_of: asOf,
    d0: D0,
    now: asOfDay + 1, // legacy field; the page counts "now" as the as-of date itself
    q: geo.q,
    agency_cols: ["name", "slug", "state", "level (c county, t town)", "signed_day", "left_day", "task_force_day", "officers"],
    seg_cols: ["state", "len_100m", "line", "agencies", "m0_100m", "m1_100m", "lonlat_1e-4_delta"],
    agencies: out,
    patrols,
    meta: {
      // Local agencies on the list that have no county or town boundary to cover: unplaced, or a town department
      // that only geocoded to its county.
      unmatched,
      roads_year: geo.sources.roads_year,
      parents: Object.entries(cfg.patrols).filter(([, p]) => p.parent).map(([st]) => st).sort(),
    },
    state_boxes: geo.state_boxes,
    routes,
  };
  return { doc, warnings, notes };
}
