import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { createDataSource, DataError, toAgencyRecord } from "./loader.ts";
import { INTERSTATES_RAW, PROVENANCE } from "./fixtures/data.ts";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const row = (slug: string, over: Record<string, unknown> = {}) => ({ slug, name: slug, state: "FL", agency_type: "County", models: ["Task Force Model"], primary_model: "Task Force Model", ...over });

// A fake site: a map of /data/dist paths to bodies, with ETags and a request log.
function site(files: Record<string, string>, manifestOver: Record<string, unknown> = {}) {
  const log: string[] = [];
  const manifest = () => {
    const datasets: Record<string, unknown> = {};
    for (const [name, file] of [["roster", "agency_index.json"], ["terminated", "terminated_agencies.json"], ["pending", "pending_agencies.json"], ["state_meta", "state_meta.json"], ["moa_documents", "moa_documents.json"]]) {
      datasets[name] = { file, sha256: sha(files[file] ?? ""), bytes: (files[file] ?? "").length, records: 0, as_of: "2026-11-10", sources: [], license: PROVENANCE.datasets.agencies_csv.license };
    }
    return JSON.stringify({ ...PROVENANCE, commit: "c1", ...manifestOver, datasets: { ...datasets, ...((manifestOver.datasets as object) ?? {}) } });
  };
  const fetch = async (url: string, init?: { headers?: Record<string, string> }) => {
    const path = new URL(url).pathname.replace(/^\/data\/dist\//, "");
    log.push(path);
    const body = path === "provenance.json" ? manifest() : files[path];
    if (body === undefined) return new Response("nope", { status: 404 });
    const etag = `"${sha(body).slice(0, 8)}"`;
    if (init?.headers?.["if-none-match"] === etag) return new Response(null, { status: 304, headers: { etag } });
    return new Response(body, { status: 200, headers: { etag } });
  };
  return { fetch, log, files };
}

function siteOf(files: Record<string, string>, over: Record<string, unknown> = {}) {
  return site({ ...files }, over);
}

const FILES = {
  "agency_index.json": JSON.stringify([row("a-fl"), row("b-fl")]),
  "terminated_agencies.json": JSON.stringify([row("gone-fl", { terminated_date: "2026-01-01" })]),
  "pending_agencies.json": "[]",
  "state_meta.json": JSON.stringify([{ state: "FL", local_le_agencies: 10, participating: 2, pct: 0.2, population_served: 1, state_local_population: 2, has_state_patrol: true }]),
  "moa_documents.json": JSON.stringify({ "https://example.test/tree/dir": [{ name: "a.pdf", url: "https://example.test/blob/dir/a.pdf", model: "Task Force Model" }] }),
  "news/FL.json": JSON.stringify({ abbr: "FL", state: "Florida", built_at: "2026-10-01", en: { tldr_html: "<p>x</p>", summary_html: "" }, es: { tldr_html: "", summary_html: "" } }),
};

test("builds McpData from the manifest and the files it names, verifying each sha256", async () => {
  const s = siteOf(FILES);
  const data = await createDataSource({ dataOrigin: "https://site.test/", fetch: s.fetch }).load();
  assert.equal(data.active.length, 2);
  assert.equal(data.terminated[0].status, "terminated");
  assert.equal(data.bySlug.get("a-fl")?.status, "active");
  assert.equal(data.stateMeta.get("FL")?.participating, 2);
  assert.equal(data.provenance.commit, "c1");
  assert.deepEqual(s.log.slice(0, 1), ["provenance.json"]);
  assert.equal(data.resolveMoaUrl("https://example.test/tree/dir"), "https://example.test/blob/dir/a.pdf");
  assert.equal(data.resolveMoaUrl("https://example.test/blob/other.pdf"), "https://example.test/blob/other.pdf");
  assert.equal((await data.news("FL"))?.brief.abbr, "FL");
  assert.equal(await data.news("TX"), null);
});

test("a file that does not match the manifest fails loudly instead of serving it", async () => {
  const s = siteOf(FILES, { datasets: { roster: { file: "agency_index.json", sha256: "0".repeat(64) } } });
  await assert.rejects(createDataSource({ dataOrigin: "https://site.test", fetch: s.fetch }).load(), (e: unknown) => e instanceof DataError && /roster .* does not match provenance\.json/.test((e as Error).message));
});

test("a manifest without a required dataset, or a 404, fails loudly", async () => {
  await assert.rejects(createDataSource({ dataOrigin: "https://site.test", fetch: site({ ...FILES, "state_meta.json": undefined as unknown as string }).fetch }).load(), /HTTP 404/);
  const s = siteOf(FILES);
  const noManifest = async (url: string) => (url.endsWith("provenance.json") ? new Response("", { status: 503 }) : s.fetch(url));
  await assert.rejects(createDataSource({ dataOrigin: "https://site.test", fetch: noManifest }).load(), /provenance\.json: HTTP 503/);
});

test("a row ICE gave no model or type loads, with the placeholder type dropped", () => {
  const r = toAgencyRecord({ slug: "x", name: "X", state: "PA", agency_type: "Unknown", models: [], primary_model: null }, "active", "roster[0]");
  assert.equal("agency_type" in r, false);
  assert.equal("primary_model" in r, false);
  assert.deepEqual(r.models, []);
});

test("a roster row missing a required field names the row", () => {
  assert.throws(() => toAgencyRecord({ slug: "x", name: "X", models: [] }, "active", "roster[3]"), /roster\[3\]: missing state/);
  assert.throws(() => toAgencyRecord("nope", "active", "roster[0]"), /not an object/);
});

test("a failed first load is not cached; the next call tries again", async () => {
  let fail = true;
  const s = siteOf(FILES);
  const flaky = async (url: string, init?: { headers?: Record<string, string> }) => (fail ? new Response("", { status: 500 }) : s.fetch(url, init));
  const src = createDataSource({ dataOrigin: "https://site.test", fetch: flaky });
  await assert.rejects(src.load(), /HTTP 500/);
  fail = false;
  assert.equal((await src.load()).active.length, 2);
});

test("after recheckMs the manifest is re-fetched conditionally; new data is rebuilt before answering, the same data is not", async () => {
  let t = 0;
  const s = siteOf(FILES);
  const src = createDataSource({ dataOrigin: "https://site.test", fetch: s.fetch, recheckMs: 1000, now: () => t });
  await src.load();
  const fetchesAfterBuild = s.log.length;

  t = 500;
  await src.load();
  assert.equal(s.log.length, fetchesAfterBuild, "no re-check before recheckMs");

  t = 1000;
  await src.load();
  await src.settle();
  assert.equal(s.log.length, fetchesAfterBuild + 1, "one conditional GET of the manifest");
  assert.equal(s.log.at(-1), "provenance.json");

  s.files["agency_index.json"] = JSON.stringify([row("a-fl"), row("b-fl"), row("c-fl")]);
  t = 2000;
  const after = await src.load();
  assert.equal(after.active.length, 3, "the re-check runs inside the request and the new build answers it");
  assert.equal(s.log.filter((f) => f === "agency_index.json").length, 2, "the roster was fetched once per build");
});

test("a failed re-check keeps serving the last good build", async () => {
  let t = 0;
  let down = false;
  const s = siteOf(FILES);
  const flaky = async (url: string, init?: { headers?: Record<string, string> }) => (down ? new Response("", { status: 502 }) : s.fetch(url, init));
  const src = createDataSource({ dataOrigin: "https://site.test", fetch: flaky, recheckMs: 1000, now: () => t });
  await src.load();
  down = true;
  t = 1000;
  const errors: unknown[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => errors.push(a);
  try {
    await src.load();
    await src.settle();
  } finally {
    console.error = orig;
  }
  assert.equal((await src.load()).active.length, 2);
  assert.equal(errors.length, 1);
});

test("a data-only deploy (same commit, same roster bytes, new built) is picked up: terminated-only change", async () => {
  let t = 0;
  const s = siteOf(FILES);
  let built = "2026-11-16T00:00:00.000Z";
  const src = createDataSource({ dataOrigin: "https://site.test", fetch: (u, i) => withBuilt(s, built, u, i), recheckMs: 1000, now: () => t });
  assert.equal((await src.load()).terminated.length, 1);
  s.files["terminated_agencies.json"] = JSON.stringify([row("gone-fl", { terminated_date: "2026-01-01" }), row("gone2-fl", { terminated_date: "2026-02-01" })]);
  built = "2026-11-17T00:00:00.000Z";
  t = 1000;
  assert.equal((await src.load()).terminated.length, 2, "rebuilt before answering");
});

// Same fake site, but the manifest's `built` is controlled by the test.
async function withBuilt(s: ReturnType<typeof siteOf>, built: string, url: string, init?: { headers?: Record<string, string> }) {
  const res = await s.fetch(url, init);
  if (!url.endsWith("provenance.json") || res.status !== 200) return res;
  const body = JSON.stringify({ ...(await res.json()), built });
  return new Response(body, { status: 200, headers: { etag: `"${sha(body).slice(0, 8)}"` } });
}

test("a failed news fetch is retried on the next call", async () => {
  const s = siteOf(FILES);
  let down = true;
  const fetch = async (url: string, init?: { headers?: Record<string, string> }) => (down && url.endsWith("news/FL.json") ? new Response("", { status: 502 }) : s.fetch(url, init));
  const data = await createDataSource({ dataOrigin: "https://site.test", fetch }).load();
  await assert.rejects(data.news("FL"), /news\/FL\.json: HTTP 502/);
  down = false;
  assert.equal((await data.news("FL"))?.brief.abbr, "FL");
});

test("a connection failure or a non-JSON body is a DataError, not a crash", async () => {
  const dead = async () => {
    throw new TypeError("fetch failed");
  };
  await assert.rejects(createDataSource({ dataOrigin: "https://site.test", fetch: dead }).load(), (e: unknown) => e instanceof DataError && /provenance\.json: fetch failed/.test((e as Error).message));
  const html = async () => new Response("<html>maintenance</html>", { status: 200 });
  await assert.rejects(createDataSource({ dataOrigin: "https://site.test", fetch: html }).load(), (e: unknown) => e instanceof DataError && /not JSON/.test((e as Error).message));
});

test("a terminated row without terminated_date fails the load and names the row", () => {
  assert.throws(() => toAgencyRecord(row("x"), "terminated", "terminated[2]"), /terminated\[2\]: terminated row without terminated_date/);
  assert.equal(toAgencyRecord(row("x"), "active", "roster[0]").status, "active");
});

test("interstates.json is fetched on first use, checked against the manifest, decoded once and retried after a failure", async () => {
  const body = JSON.stringify(INTERSTATES_RAW);
  const entry = (sha256: string) => ({ datasets: { interstates: { file: "interstates.json", sha256, bytes: body.length, records: 3, as_of: "2026-11-10", sources: [], license: PROVENANCE.datasets.agencies_csv.license } } });
  const s = siteOf({ ...FILES, "interstates.json": body }, entry(sha(body)));
  let down = true;
  const fetch = async (url: string, init?: { headers?: Record<string, string> }) => (down && url.endsWith("interstates.json") ? new Response("", { status: 502 }) : s.fetch(url, init));
  const data = await createDataSource({ dataOrigin: "https://site.test", fetch }).load();
  assert.equal(s.log.includes("interstates.json"), false);
  await assert.rejects(data.interstates!(), /interstates \(interstates\.json\): HTTP 502/);
  down = false;
  const first = await data.interstates!();
  assert.equal(first.model.asOf, "2026-11-10");
  assert.deepEqual(first.model.routes.map((r) => r.r), ["I-10", "I-4", "I-25"]);
  assert.equal(first.sha256, sha(body));
  assert.equal(await data.interstates!(), first);
  const bad = await createDataSource({ dataOrigin: "https://site.test", fetch: siteOf({ ...FILES, "interstates.json": body }, entry("0".repeat(64))).fetch }).load();
  await assert.rejects(bad.interstates!(), /does not match provenance\.json/);
  assert.equal((await createDataSource({ dataOrigin: "https://site.test", fetch: siteOf(FILES).fetch }).load()).interstates, undefined);
});
