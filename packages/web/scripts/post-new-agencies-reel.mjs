// Post the week's-signings Reel (#351) when ICE has published an update we
// haven't posted yet. The gate is the data (David, 2026-10-22: "we post when
// there's new data, that's the gate"): each language's Reel covers one ICE
// update (its `release`), and a record in the archive bucket remembers the last
// release handled per platform and language. A deploy that re-bakes the same
// release (a code change, a re-run) is a no-op here.
//
// Reads what bake-new-agencies-video.mjs wrote and publish-map-assets uploaded:
//   new-agencies-latest-<lang>.{json,mp4,png}   caption, title + release; video; cover
// and keeps:
//   social/new-agencies-posted.json             { <platform>: { <lang>: { release, how, url, at } } }
//
// Platforms: Instagram (a public Reel, through publish-social-instagram.mjs)
// and YouTube (a Short, through publish-social-youtube.mjs; private until
// published in Studio, since the API project is unverified). A platform with
// no credentials in the environment is skipped and left pending.
//
// Three modes:
//   (default)       dry run: print what would happen, change nothing
//   --notify-only   email the Reels and captions for a manual post, and record
//                   the release on every platform so nothing repeats
//   --confirm       post each pending Reel, record each as it lands, and email
//                   a summary (with the YouTube Studio links to publish)
//
//   pnpm social:reel:prod                                   # dry run
//   pnpm social:reel:prod -- --confirm --only instagram --lang en
//
// Flags:
//   --lang <en|es>                    only this language (default: both)
//   --only <instagram|youtube>        only this platform (default: both)
//   --repost                          ignore the record
// Env: INSTAGRAM_* and YOUTUBE_* (see the two publishers), NOTIFY_EMAIL_* (see
// social-notify.mjs). Run under `sst shell` so the bucket resolves, or set
// MAP_ARCHIVE_BUCKET.
import { execFileSync, spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sendEmail } from "./social-notify.mjs";
import { archiveBucket, assetBaseUrl } from "./social-assets.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const valueOf = (flag) => {
  const eq = args.find((a) => a.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
};
const die = (msg) => {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
};

const confirm = has("--confirm");
const notifyOnly = has("--notify-only");
const repost = has("--repost");
const langs = valueOf("--lang") ? [valueOf("--lang")] : ["en", "es"];
const stage = process.env.STAGE || process.env.SST_STAGE || "(unknown)";
const RECORD_KEY = "social/new-agencies-posted.json";

// Each platform: whether its credentials are here, and how to post one Reel.
// `run` returns the post's URL, or null on failure.
const node = (script, argv) => {
  const res = spawnSync("node", [resolve(__dirname, script), ...argv], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  process.stdout.write(res.stdout ?? "");
  return res.status === 0 ? res.stdout ?? "" : null;
};
const PLATFORMS = {
  instagram: {
    ready: () => !!(process.env.INSTAGRAM_ACCESS_TOKEN && process.env.INSTAGRAM_USER_ID),
    run: (r) => {
      const out = node("publish-social-instagram.mjs", ["--confirm", "--lang", r.lang, "--video-url", r.video, "--cover-url", r.cover, "--caption", r.meta.caption]);
      return out && (/✓ Posted: (\S+)/.exec(out)?.[1] ?? null);
    },
  },
  youtube: {
    ready: () => !!(process.env.YOUTUBE_CLIENT_ID && process.env.YOUTUBE_CLIENT_SECRET && process.env.YOUTUBE_REFRESH_TOKEN),
    run: (r) => {
      const out = node("publish-social-youtube.mjs", ["--confirm", "--no-notify", "--lang", r.lang, "--video-url", r.video, "--title", r.meta.title, "--description", r.meta.caption]);
      return out && (/✓ Uploaded: (\S+)/.exec(out)?.[1] ?? null);
    },
  },
};
const platforms = valueOf("--only") ? [valueOf("--only")] : Object.keys(PLATFORMS);

if (confirm && notifyOnly) die("Pick one of --confirm and --notify-only.");
if (langs.some((l) => !["en", "es"].includes(l))) die("--lang must be en or es.");
if (platforms.some((p) => !PLATFORMS[p])) die(`--only must be one of ${Object.keys(PLATFORMS).join(", ")}.`);

const base = await assetBaseUrl();
const bucket = await archiveBucket();
if (!base || !bucket) die("Can't resolve the archive bucket. Run under `sst shell`, or set MAP_ARCHIVE_BUCKET.");

const getJson = async (url) => {
  const res = await fetch(url, { cache: "no-store" });
  if (res.status === 404 || res.status === 403) return null; // S3 answers 403 for a missing key without list rights
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return res.json();
};

const record = (await getJson(`${base}/${RECORD_KEY}`)) ?? {};
const reels = [];
for (const lang of langs) {
  const meta = await getJson(`${base}/new-agencies-latest-${lang}.json`);
  if (!meta) {
    console.log(`  ${lang}: no published Reel yet (new-agencies-latest-${lang}.json), skipping`);
    continue;
  }
  const video = `${base}/new-agencies-latest-${lang}.mp4`;
  const cover = `${base}/new-agencies-latest-${lang}.png`;
  for (const platform of platforms) {
    const last = record[platform]?.[lang];
    const reason =
      meta.newCount === 0 ? "no signings in the week, nothing to post"
      : !repost && last && last.release >= meta.release ? `release ${meta.release} already handled (${last.how} ${last.at})`
      : null;
    reels.push({ lang, platform, meta, video, cover, pending: !reason, reason });
  }
}

const mode = confirm ? "POST (--confirm)" : notifyOnly ? "EMAIL (--notify-only)" : "DRY RUN";
console.log(`\nNew-agencies Reel — ${mode}`);
console.log(`  stage:  ${stage}`);
console.log(`  record: s3://${bucket}/${RECORD_KEY} ${JSON.stringify(record)}`);
for (const lang of langs) {
  const mine = reels.filter((r) => r.lang === lang);
  if (!mine.length) continue;
  const { meta, video, cover } = mine[0];
  console.log(`\n  [${lang}] ICE update ${meta.release} (week ${meta.weekStart} – ${meta.release}), +${meta.newCount}`);
  for (const r of mine) {
    const creds = PLATFORMS[r.platform].ready() ? "" : " (no credentials here)";
    console.log(`    ${r.platform}: ${r.pending ? `pending${creds}` : `skip, ${r.reason}`}`);
  }
  console.log(`    video: ${video}\n    cover: ${cover}\n    title: ${meta.title}\n    caption: |`);
  for (const line of meta.caption.split("\n")) console.log(`      ${line}`);
}

const pending = reels.filter((r) => r.pending);
if (!pending.length) {
  console.log("\nNothing pending.\n");
  process.exit(0);
}
if (!confirm && !notifyOnly) {
  console.log("\nDry run: nothing posted, emailed or recorded.\n");
  process.exit(0);
}

const at = new Date().toISOString();
const remember = (r, how, url) => {
  record[r.platform] = { ...record[r.platform], [r.lang]: { release: r.meta.release, how, url, at } };
  execFileSync("aws", [
    "s3", "cp", "-", `s3://${bucket}/${RECORD_KEY}`,
    "--content-type", "application/json",
    "--cache-control", "no-cache",
    "--only-show-errors",
  ], { input: JSON.stringify(record, null, 2) + "\n", stdio: ["pipe", "inherit", "inherit"] });
};
const byLang = (list) => [...new Set(list.map((r) => r.lang))].map((lang) => list.find((r) => r.lang === lang));
const release = pending[0].meta.release;

if (notifyOnly) {
  const lines = [`ICE's 287(g) list updated ${release}. The Reel for the week's signings is ready to post by hand.`, ""];
  for (const r of byLang(pending)) {
    lines.push(`${r.lang === "en" ? "ENGLISH" : "ESPAÑOL"} (+${r.meta.newCount})`, `  Video: ${r.video}`, `  Cover: ${r.cover}`, `  Title: ${r.meta.title}`, "  Caption:");
    for (const c of r.meta.caption.split("\n")) lines.push(`    ${c}`);
    lines.push("");
  }
  lines.push("These links are the moving -latest copies; post before the next ICE update replaces them.", "", "— 287(g) Watch social pipeline (#351)");
  await sendEmail({ subject: `[287g social] 🎬 New-agencies Reel ready — ICE update ${release} — your move (${stage})`, body: lines.join("\n") });
  for (const r of pending) remember(r, "emailed", r.video);
  console.log(`\n✓ Emailed and recorded: ${pending.map((r) => `${r.platform}/${r.lang}`).join(", ")}\n`);
  process.exit(0);
}

// --confirm: one post per pending platform and language, each recorded as it
// lands, so a failure in one doesn't repost the others next time.
const done = [];
let failed = 0;
for (const r of pending) {
  if (!PLATFORMS[r.platform].ready()) {
    console.log(`· [${r.platform}/${r.lang}] no credentials, left pending`);
    continue;
  }
  const url = PLATFORMS[r.platform].run(r);
  if (!url) {
    failed++;
    console.error(`✗ [${r.platform}/${r.lang}] failed`);
    continue;
  }
  remember(r, "posted", url);
  done.push({ ...r, url });
  console.log(`✓ [${r.platform}/${r.lang}] ${url}`);
}

if (done.length || failed) {
  const lines = [`The Reel for ICE's ${release} update:`, ""];
  for (const d of done) {
    lines.push(`  ${d.platform} (${d.lang}): ${d.url}`);
    const yt = d.platform === "youtube" && /youtu\.be\/([\w-]+)/.exec(d.url)?.[1];
    if (yt) lines.push(`    private until published: https://studio.youtube.com/video/${yt}/edit`);
  }
  if (failed) lines.push("", `${failed} post(s) failed; see the workflow run logs. They stay pending for the next run.`);
  lines.push("", "Files (the -latest copies, replaced at the next ICE update):");
  for (const r of byLang(pending)) lines.push(`  ${r.lang.toUpperCase()} video: ${r.video}`, `  ${r.lang.toUpperCase()} cover: ${r.cover}`);
  lines.push("", "— 287(g) Watch social pipeline (#351)");
  await sendEmail({
    subject: `[287g social] 🎬 Reel ${!failed ? "posted" : done.length ? "partly posted" : "post failed"} — ICE update ${release} (${stage})`,
    body: lines.join("\n"),
  });
}
process.exit(failed ? 1 : 0);
