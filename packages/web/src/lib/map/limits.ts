type Bounds = [[number, number], [number, number]];

// Enough to see the neighbors, not the continent.
export const ZOOM_OUT_ALLOWANCE = 1.5;

const TILE = 512;
const mercX = (lng: number) => (lng + 180) / 360;
const mercY = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
const lngOf = (x: number) => x * 360 - 180;
const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

// The pan limit is the whole viewport at the floor zoom, not the subject's own box: MapLibre zooms
// in past the floor whenever maxBounds is narrower than the screen, which cropped tall states.
export function panLimit(bounds: Bounds, floorZoom: number, widthPx: number, heightPx: number, pad = 0.02): Bounds {
  const [[w, s], [e, n]] = bounds;
  const world = TILE * Math.pow(2, floorZoom);
  const cx = (mercX(w) + mercX(e)) / 2, cy = (mercY(n) + mercY(s)) / 2;
  const hw = ((widthPx / world) * (1 + pad)) / 2, hh = ((heightPx / world) * (1 + pad)) / 2;
  return [
    [Math.max(-180, Math.min(w, lngOf(cx - hw))), Math.max(-85, Math.min(s, latOf(cy + hh)))],
    [Math.min(180, Math.max(e, lngOf(cx + hw))), Math.min(85, Math.max(n, latOf(cy - hh)))],
  ];
}
