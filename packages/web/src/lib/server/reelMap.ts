// Lower-48 SVG geometry for the new-agencies Reel (#351): one Albers projection
// for the whole country, fitted to the Reel's map box, so the page can draw the
// states and every agency dot without WebGL and zoom by moving the viewBox.
// Built once per process from the same us-inset.geojson the site's maps use;
// the lower 48 sit at their real coordinates in that file.
import { STATE_NAMES } from "$lib/states";

type Pt = [number, number];
type Feature = { properties: { name?: string }; geometry: { type: string; coordinates: unknown } };

export type ReelState = { abbr: string; d: string; box: [number, number, number, number] };
export type ReelGeometry = { w: number; h: number; states: ReelState[]; project: (lng: number, lat: number) => Pt };

const OFF_MAP = new Set(["AK", "HI", "PR", "GU", "VI", "AS", "MP"]);
const NAME_TO_ABBR = Object.fromEntries(Object.entries(STATE_NAMES).map(([abbr, name]) => [name, abbr]));

// Albers equal-area conic with d3's USA parallels (29.5°, 45.5°) and central
// meridian 96°W. y is flipped for SVG.
const RAD = Math.PI / 180;
const P1 = 29.5 * RAD;
const P2 = 45.5 * RAD;
const LNG0 = -96 * RAD;
const LAT0 = 37.5 * RAD;
const N = (Math.sin(P1) + Math.sin(P2)) / 2;
const C = Math.cos(P1) ** 2 + 2 * N * Math.sin(P1);
const RHO0 = Math.sqrt(C - 2 * N * Math.sin(LAT0)) / N;
const albers = (lng: number, lat: number): Pt => {
  const rho = Math.sqrt(C - 2 * N * Math.sin(lat * RAD)) / N;
  const theta = N * (lng * RAD - LNG0);
  return [rho * Math.sin(theta), -(RHO0 - rho * Math.cos(theta))];
};

const ringsOf = (g: Feature["geometry"]): Pt[][] =>
  g.type === "Polygon" ? (g.coordinates as Pt[][]) : g.type === "MultiPolygon" ? (g.coordinates as Pt[][][]).flat() : [];

const r1 = (v: number) => Math.round(v * 10) / 10;

export function buildReelGeometry(inset: { features: Feature[] }, w: number, h: number, pad = 6): ReelGeometry {
  const shapes = inset.features
    .map((f) => ({ abbr: NAME_TO_ABBR[f.properties.name ?? ""], rings: ringsOf(f.geometry).map((r) => r.map(([x, y]) => albers(x, y))) }))
    .filter((s) => s.abbr && !OFF_MAP.has(s.abbr));

  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of shapes)
    for (const ring of s.rings)
      for (const [x, y] of ring) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x);
        y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
  const k = Math.min((w - 2 * pad) / (x1 - x0), (h - 2 * pad) / (y1 - y0));
  const ox = (w - k * (x1 - x0)) / 2;
  const oy = (h - k * (y1 - y0)) / 2;
  const fit = ([x, y]: Pt): Pt => [ox + k * (x - x0), oy + k * (y - y0)];

  const states = shapes.map(({ abbr, rings }): ReelState => {
    let [bx0, by0, bx1, by1] = [Infinity, Infinity, -Infinity, -Infinity];
    const parts: string[] = [];
    for (const ring of rings) {
      // Thin to ~0.5 units apart: the full-resolution file is ten times what a phone frame can show.
      let last: Pt | null = null;
      const pts: Pt[] = [];
      for (const p of ring) {
        const q = fit(p);
        bx0 = Math.min(bx0, q[0]); bx1 = Math.max(bx1, q[0]);
        by0 = Math.min(by0, q[1]); by1 = Math.max(by1, q[1]);
        if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) >= 0.5) pts.push((last = q));
      }
      if (pts.length > 2) parts.push(`M${pts.map(([x, y]) => `${r1(x)},${r1(y)}`).join("L")}Z`);
    }
    return { abbr, d: parts.join(""), box: [r1(bx0), r1(by0), r1(bx1), r1(by1)] };
  });

  return { w, h, states, project: (lng, lat) => fit(albers(lng, lat)).map(r1) as Pt };
}

type Fetch = typeof globalThis.fetch;
const cache = new Map<string, Promise<ReelGeometry>>();

export function getReelGeometry(fetch: Fetch, w: number, h: number): Promise<ReelGeometry> {
  const key = `${w}x${h}`;
  let hit = cache.get(key);
  if (!hit) {
    hit = fetch("/us-inset.geojson").then((r) => r.json()).then((inset) => buildReelGeometry(inset, w, h));
    cache.set(key, hit);
  }
  return hit;
}

export const isLower48 = (abbr: string) => !OFF_MAP.has(abbr);
