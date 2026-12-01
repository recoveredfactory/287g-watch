#!/usr/bin/env node
// Bake the new-agencies Reel (#351): the week's signings, 9:16, from the
// dedicated /<lang>/video/new-agencies route. Writes three files per language
// to .assets/video/ for publish-map-assets to upload:
//
//   new-agencies-<lang>.mp4   the Reel
//   new-agencies-<lang>.png   its cover (every new dot in, the count up)
//   new-agencies-<lang>.json  what the social job needs: the ICE update it
//                             covers, the week, the count and the caption
//
// The route is WYSIWYG like /video/national (see bake-map-trend-video.mjs):
// window.__bake.ready() / bounds() / seek(t) / meta(). It draws SVG, not WebGL,
// so there's no map-ready wait or renderer check. The storyboard length varies
// with the week (a zoom per state with two or more signings), so the page sets
// it.
//
// Usage:
//   pnpm bake:new-agencies-video --lang=en
//   pnpm bake:new-agencies-video --lang=es --url=http://localhost:5173/es/video/new-agencies
//   pnpm bake:new-agencies-video --fps=30 --keep-frames

import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { launchOptions, FRAME_EXT, frameShotOpts } from "./bake-common.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, "..", ".assets", "video");

const args = process.argv.slice(2);
const argValue = (flag) => {
  const eq = args.find((a) => a.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
};

const LANG = argValue("--lang") ?? "en";
const URL = argValue("--url") ?? `https://287g.recoveredfactory.net/${LANG}/video/new-agencies`;
const FPS = Number(argValue("--fps") ?? 24);
const KEEP_FRAMES = args.includes("--keep-frames");
// GIF: map-trend's recipe (downscaled, palette-quantized, holding the last
// frame before it loops) for /downloads (#367).
const GIF_FPS = Math.min(FPS, 15);
const GIF_WIDTH = Number(argValue("--gif-width") ?? 540);
const GIF_HOLD = Number(argValue("--gif-hold") ?? 2);
const PREFIX = `new-agencies-${LANG}`;
const FRAMES_DIR = path.join(OUT_DIR, `frames-${PREFIX}`);

const run = (cmd, argv) =>
  new Promise((resolve, reject) => {
    const p = spawn(cmd, argv, { stdio: ["ignore", "inherit", "inherit"] });
    p.on("error", () => reject(new Error(`${cmd} not found on PATH`)));
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`))));
  });

await run("ffmpeg", ["-version", "-hide_banner", "-loglevel", "quiet"]);
await mkdir(OUT_DIR, { recursive: true });
await rm(FRAMES_DIR, { recursive: true, force: true });
await mkdir(FRAMES_DIR, { recursive: true });

console.log(`[snap] launching chromium…`);
const browser = await chromium.launch(launchOptions());
const page = await (await browser.newContext({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 })).newPage();

console.log(`[snap] loading ${URL}…`);
await page.goto(URL, { waitUntil: "networkidle", timeout: 60_000 });
await page.waitForFunction(() => typeof window.__bake?.seek === "function" && window.__bake.ready() === true, null, {
  timeout: 30_000,
});

const { totalSeconds } = await page.evaluate(() => window.__bake.bounds());
const meta = await page.evaluate(() => window.__bake.meta());
const frames = Math.max(1, Math.round(FPS * totalSeconds));
console.log(`[bounds] release=${meta.release} new=${meta.newCount} totalSeconds=${totalSeconds} → ${frames} frames @ ${FPS}fps`);

const canvas = page.locator("[data-video-canvas]").first();
await canvas.waitFor({ state: "visible" });

// Seek, then wait a frame so Svelte has committed the DOM before the capture.
const seek = (t) =>
  page.evaluate((v) => {
    window.__bake.seek(v);
    return new Promise((r) => requestAnimationFrame(() => r()));
  }, t);

const COVER_PATH = path.join(OUT_DIR, `${PREFIX}.png`);
await seek(meta.coverAt);
await canvas.screenshot({ path: COVER_PATH });

const t0 = Date.now();
for (let i = 0; i < frames; i++) {
  await seek(frames === 1 ? 0 : (i / (frames - 1)) * totalSeconds);
  await canvas.screenshot({ path: path.join(FRAMES_DIR, `frame_${String(i).padStart(5, "0")}.${FRAME_EXT}`), ...frameShotOpts() });
  if ((i + 1) % 30 === 0 || i === frames - 1) process.stdout.write(`  ${i + 1}/${frames} (${((Date.now() - t0) / 1000).toFixed(1)}s)\r`);
}
console.log(`\n[snap] ${frames} frames in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
await browser.close();

const MP4_PATH = path.join(OUT_DIR, `${PREFIX}.mp4`);
console.log(`[mp4] encoding ${MP4_PATH}…`);
await run("ffmpeg", [
  "-y", "-loglevel", "error",
  "-framerate", String(FPS),
  "-i", path.join(FRAMES_DIR, `frame_%05d.${FRAME_EXT}`),
  "-c:v", "libx264",
  "-pix_fmt", "yuv420p",
  "-crf", "18",
  "-preset", "slow",
  "-movflags", "+faststart",
  MP4_PATH,
]);

const GIF_PATH = path.join(OUT_DIR, `${PREFIX}.gif`);
const PALETTE_PATH = path.join(OUT_DIR, `_palette-${PREFIX}.png`);
// The hold goes into both passes so the palette covers the frame it clones.
const GIF_VF = `tpad=stop_duration=${GIF_HOLD}:stop_mode=clone,fps=${GIF_FPS},scale=${GIF_WIDTH}:-1:flags=lanczos`;
console.log(`[gif] encoding ${GIF_PATH}…`);
await run("ffmpeg", [
  "-y", "-loglevel", "error",
  "-framerate", String(FPS),
  "-i", path.join(FRAMES_DIR, `frame_%05d.${FRAME_EXT}`),
  "-vf", `${GIF_VF},palettegen=stats_mode=diff`,
  PALETTE_PATH,
]);
await run("ffmpeg", [
  "-y", "-loglevel", "error",
  "-framerate", String(FPS),
  "-i", path.join(FRAMES_DIR, `frame_%05d.${FRAME_EXT}`),
  "-i", PALETTE_PATH,
  "-lavfi", `${GIF_VF} [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=5`,
  GIF_PATH,
]);
await rm(PALETTE_PATH, { force: true });
if (!KEEP_FRAMES) await rm(FRAMES_DIR, { recursive: true, force: true });

const JSON_PATH = path.join(OUT_DIR, `${PREFIX}.json`);
const { coverAt, ...post } = meta;
await writeFile(JSON_PATH, JSON.stringify({ lang: LANG, seconds: Math.round(totalSeconds * 10) / 10, ...post }, null, 2) + "\n");

console.log(`\n✓ ${MP4_PATH}\n✓ ${GIF_PATH}\n✓ ${COVER_PATH}\n✓ ${JSON_PATH}`);
process.exit(0);
