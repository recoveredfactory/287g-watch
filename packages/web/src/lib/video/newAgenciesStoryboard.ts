// ── New-agencies Reel storyboard (#351) ─────────────────────────────────────
// Timing for /video/new-agencies. The page renders frameAt(t); the bake reads
// totalSeconds(states) to size its frame sweep.
//
//   open     — the count is up at once (the first frame is the hook); the map
//              shows the agencies that signed before the week
//   reveal   — the week's agencies pop in, in signing order
//   settle   — a beat on the national picture
//   per stop — each state with two or more, most first, then the national
//   screen of states with one:
//     fly    — the camera moves to the stop; its list fades in
//     hold   — read the names; a state's biggest new agencies are labeled
//   home     — the camera returns to the nation
//   close    — the running total and where to look up your county

export const BEATS = {
  open: 0.4,
  reveal: 1.5,
  settle: 1.0, // the new dots need a beat to land; the first zoom starts at 2.9 s
  fly: 0.9,
  hold: 3.2,
  home: 0.9,
  close: 3.0,
} as const;

export type Box = [number, number, number, number]; // x, y, w, h (viewBox)
export type Panel = "count" | "state" | "close";
export type Frame = {
  reveal: number; // 0 = only the agencies already listed, 1 = every new one in
  cam: Box;
  panel: Panel;
  stateIdx: number; // which state's list shows (panel === "state")
  panelIn: number; // 0→1 fade of the current panel
  labelIn: number; // 0→1 fade of a state's map labels, on its hold
  // While the camera moves: the stop it left (-1 for the nation) and how far
  // along it is, eased like the camera, so a stop's highlight can fade out as
  // the next one's fades in. Holding, fromIdx is -1 and p is 1.
  fromIdx: number;
  p: number;
};

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);
const lerpBox = (a: Box, b: Box, p: number): Box => a.map((v, i) => v + (b[i] - v) * p) as Box;
const LABEL_FADE = 0.3;

export const totalSeconds = (states: number) =>
  BEATS.open + BEATS.reveal + BEATS.settle + states * (BEATS.fly + BEATS.hold) + BEATS.home + BEATS.close;

// `nation` is the full map's box; `boxes` the camera box for each state shown.
export function frameAt(t: number, nation: Box, boxes: Box[]): Frame {
  let at = Math.max(0, Math.min(t, totalSeconds(boxes.length)));

  const still = { fromIdx: -1, p: 1 };
  if (at < BEATS.open) return { reveal: 0, cam: nation, panel: "count", stateIdx: -1, panelIn: 1, labelIn: 0, ...still };
  at -= BEATS.open;
  if (at < BEATS.reveal) return { reveal: at / BEATS.reveal, cam: nation, panel: "count", stateIdx: -1, panelIn: 1, labelIn: 0, ...still };
  at -= BEATS.reveal;
  if (at < BEATS.settle) return { reveal: 1, cam: nation, panel: "count", stateIdx: -1, panelIn: 1, labelIn: 0, ...still };
  at -= BEATS.settle;

  for (let i = 0; i < boxes.length; i++) {
    const from = i === 0 ? nation : boxes[i - 1];
    if (at < BEATS.fly) {
      const p = at / BEATS.fly;
      return {
        reveal: 1,
        cam: lerpBox(from, boxes[i], ease(p)),
        panel: "state",
        stateIdx: i,
        panelIn: clamp01(p * 2 - 0.6),
        labelIn: 0,
        fromIdx: i - 1,
        p: ease(p),
      };
    }
    at -= BEATS.fly;
    if (at < BEATS.hold)
      return { reveal: 1, cam: boxes[i], panel: "state", stateIdx: i, panelIn: 1, labelIn: clamp01(at / LABEL_FADE), ...still };
    at -= BEATS.hold;
  }

  const last = boxes.length ? boxes[boxes.length - 1] : nation;
  if (at < BEATS.home) {
    const p = at / BEATS.home;
    return {
      reveal: 1,
      cam: lerpBox(last, nation, ease(p)),
      panel: "close",
      stateIdx: -1,
      panelIn: clamp01(p * 2 - 0.6),
      labelIn: 0,
      fromIdx: boxes.length - 1,
      p: ease(p),
    };
  }
  return { reveal: 1, cam: nation, panel: "close", stateIdx: -1, panelIn: 1, labelIn: 0, ...still };
}

// What the ?preview readout calls the beat at `t`; `stops` names each stop.
export function sceneLabel(t: number, stops: string[]): string {
  const f = frameAt(t, [0, 0, 1, 1], stops.map(() => [0, 0, 1, 1] as Box));
  if (f.panel === "count") return f.reveal < 1 ? "Count + reveal" : "Settle (national)";
  if (f.panel === "state") return `${f.stateIdx + 1}/${stops.length}: ${stops[f.stateIdx]}`;
  return "Close";
}

// The camera box for a state: its bounds padded and widened to the map's
// aspect, never tighter than a quarter of the country so Rhode Island doesn't
// fill the frame.
export function stateBox(box: [number, number, number, number], w: number, h: number): Box {
  const [x0, y0, x1, y1] = box;
  const pad = 0.12;
  let bw = (x1 - x0) * (1 + 2 * pad);
  let bh = (y1 - y0) * (1 + 2 * pad);
  const aspect = w / h;
  if (bw / bh < aspect) bw = bh * aspect;
  else bh = bw / aspect;
  if (bw < w / 4) [bw, bh] = [w / 4, h / 4];
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return [cx - bw / 2, cy - bh / 2, bw, bh];
}
