import assert from "node:assert/strict";
import { test } from "node:test";
import { assembleEnvelope, compact, ToolError } from "./envelope.ts";
import { licenseBlock } from "./license.ts";
import { DataError } from "./errors.ts";
import { CTX, fixtureData, INTERSTATES_RAW, NEWS_FL, withStateAgency } from "./fixtures/data.ts";
import { decode, stateShares } from "shared/interstates";
import { getInterstate, type RouteAnswer, type RouteList } from "./tools/get_interstate.ts";
import { sanitize } from "./sanitize.ts";
import { TOOLS } from "./tools/index.ts";
import { getAgency } from "./tools/get_agency.ts";
import { getAgreementText } from "./tools/get_agreement_text.ts";
import { getStateSummary } from "./tools/get_state_summary.ts";
import { listRosterChanges } from "./tools/list_roster_changes.ts";
import { listNews } from "./tools/list_news.ts";
import { countyName, REGIONS } from "./regions.ts";
import { searchAgencies } from "./tools/search_agencies.ts";
import { exportDataset } from "./tools/export_dataset.ts";
import { countAgencies } from "./tools/count_agencies.ts";
import { countIceRecords } from "./tools/count_ice_records.ts";
import { nearestSlugs } from "./suggest.ts";
import type { AgencyRecord, McpData } from "./types.ts";

const data = fixtureData();
const SAMPLE_ARGS: Record<string, Record<string, unknown>> = {
  search_agencies: { state: "FL" },
  get_agency: { slug: "collier-county-sheriffs-office-fl" },
  get_agreement_text: { slug: "collier-county-sheriffs-office-fl", section: "all" },
  list_roster_changes: { since: "2025-01-01" },
  get_state_summary: { abbr: "FL" },
  list_news: { state: "FL" },
  count_agencies: { group_by: ["state", "model"] },
  count_ice_records: { record: "detainers", group_by: ["state"] },
  get_interstate: { route: "I-10" },
  export_dataset: {},
  get_entry: { id: "model_jem" },
};

test("tools are listed in a fixed order with titles", () => {
  assert.deepEqual(TOOLS.map((t) => t.name), ["search_agencies", "get_agency", "get_agreement_text", "list_roster_changes", "get_state_summary", "list_news", "count_agencies", "count_ice_records", "get_interstate", "export_dataset", "get_entry"]);
  for (const t of TOOLS) assert.ok(t.title && t.description && t.inputSchema);
});

test("every tool returns sources, as_of and no withheld field, and is deterministic", async () => {
  for (const tool of TOOLS) {
    const a = await tool.run(SAMPLE_ARGS[tool.name], data, CTX);
    const b = await tool.run(SAMPLE_ARGS[tool.name], data, CTX);
    assert.ok(a.sources.length > 0, `${tool.name} sources`);
    assert.ok(Object.keys(a.as_of).length > 0, `${tool.name} as_of`);
    const json = JSON.stringify(compact(sanitize(a)));
    assert.equal(json, JSON.stringify(compact(sanitize(b))), `${tool.name} deterministic`);
    assert.equal(json.includes("null"), false, `${tool.name} has null after compact`);
  }
});

test("search folds accents, filters by model alias and type misspelling, and paginates", async () => {
  const dona = await searchAgencies.run({ q: "dona ana", status: "all" }, data, CTX);
  assert.deepEqual(dona.data.map((r) => r.slug), ["dona-ana-county-sheriffs-office-nm"]);
  const wso = await searchAgencies.run({ model: "WSO" }, data, CTX);
  assert.equal(wso.data.length, 2);
  const muni = await searchAgencies.run({ agency_type: "Municipality", status: "all" }, data, CTX);
  assert.deepEqual(muni.data.map((r) => r.slug).sort(), ["doral-police-department-fl", "doral-police-department-fl-1", "old-town-police-department-fl"]);
  const p1 = await searchAgencies.run({ status: "all", limit: 2 }, data, CTX);
  assert.equal(p1.data.length, 2);
  assert.ok(p1.next_cursor);
  const p2 = await searchAgencies.run({ status: "all", limit: 2, cursor: p1.next_cursor }, data, CTX);
  assert.notDeepEqual(p2.data[0].slug, p1.data[0].slug);
  await assert.rejects(async () => (searchAgencies.run({ state: "ZZ" }, data, CTX)), ToolError);
  await assert.rejects(async () => (searchAgencies.run({ model: "secret police" }, data, CTX)), ToolError);
});

test("get_agency resolves redirects, suggests on a miss, and cites the documents", async () => {
  const viaRedirect = await getAgency.run({ slug: "goliad-county-sheriffs-office-tx-1" }, data, CTX);
  assert.equal((viaRedirect.data as { slug: string }).slug, "collier-county-sheriffs-office-fl");
  assert.ok(viaRedirect.sources.some((s) => s.url.endsWith("collier-jem.pdf")));
  assert.ok(viaRedirect.sources.some((s) => s.title.startsWith("FBI Law Enforcement Employees")));
  assert.equal(viaRedirect.as_of.fbi_lee, "2025");
  try {
    await getAgency.run({ slug: "collier-county-sherif-office-fl" }, data, CTX);
    assert.fail("expected ToolError");
  } catch (e) {
    assert.ok(e instanceof ToolError);
    assert.match(e.message, /collier-county-sheriffs-office-fl/);
  }
  await assert.rejects(async () => (getAgency.run({ slug: "../etc" }, data, CTX)), ToolError);
  const docs = await getAgency.run({ slug: "collier-county-sheriffs-office-fl", detail: "documents" }, data, CTX);
  assert.equal(docs.links?.length, 1);
  assert.equal(docs.links?.[0].mimeType, "application/pdf");
  const summary = await getAgency.run({ slug: "collier-county-sheriffs-office-fl", detail: "summary" }, data, CTX);
  assert.equal("history" in (summary.data as object), false);
  const full = await getAgency.run({ slug: "collier-county-sheriffs-office-fl" }, data, CTX);
  assert.equal("history" in (full.data as object), true);
});

test("list_roster_changes validates dates and agrees with the state summary's 30-day window", async () => {
  await assert.rejects(async () => (listRosterChanges.run({ since: "yesterday" }, data, CTX)), ToolError);
  await assert.rejects(async () => (listRosterChanges.run({ since: "2026-01-02", until: "2026-01-01" }, data, CTX)), ToolError);
  const state = await getStateSummary.run({ abbr: "FL" }, data, CTX);
  const { since, until } = state.data.changes_30d;
  const changes = await listRosterChanges.run({ since, until, state: "FL" }, data, CTX);
  assert.deepEqual(changes.data.summary, { added: state.data.changes_30d.added, removed: state.data.changes_30d.removed, model_changes: state.data.changes_30d.model_changes });
});

test("get_state_summary carries the brief as text, its links as sources, and both dates", async () => {
  const fl = await getStateSummary.run({ abbr: "FL" }, data, CTX);
  assert.equal(fl.data.active, 3);
  assert.equal(fl.data.terminated, 1);
  assert.equal(fl.data.by_model["Warrant Service Officer"], 2);
  assert.equal(fl.data.news_brief?.tldr?.includes("<"), false);
  assert.equal(fl.as_of.news, "2026-09-15");
  assert.ok(fl.sources.some((s) => s.url === "https://www.example-news.com/story" && s.publisher === "example-news.com"));
  const es = await getStateSummary.run({ abbr: "FL", lang: "es" }, data, CTX);
  assert.match(es.data.news_brief!.tldr!, /amplió/);
  const nm = await getStateSummary.run({ abbr: "nm" }, data, CTX);
  assert.equal(nm.data.news_brief, undefined);
  assert.equal(nm.data.coverage, undefined);
  await assert.rejects(async () => getStateSummary.run({ abbr: "__proto__" }, data, CTX), ToolError);
});

test("export_dataset links to files with checksum and record count, never rows", async () => {
  const all = await exportDataset.run({}, data, CTX);
  assert.equal(all.links?.length, 3);
  assert.ok(all.links?.every((l) => l.uri.startsWith(`${CTX.origin}/data/dist/`)));
  const csv = await exportDataset.run({ dataset: "agencies_csv" }, data, CTX);
  assert.equal(csv.links?.[0].description?.includes("2499 records"), true);
  assert.equal(JSON.stringify(csv.data).includes("alaska"), false);
});

test("every answer points one layer deeper or wider, with a count behind each hint", async () => {
  const agency = await getAgency.run({ slug: "collier-county-sheriffs-office-fl" }, data, CTX);
  assert.deepEqual(agency.next?.map((n) => n.tool), ["get_agreement_text", "get_state_summary"]);
  assert.match(agency.next![0].why, /^the text of the agreement Collier County Sheriff's Office signed, by section$/);
  assert.match(agency.next![1].why, /^\d+ active agencies in Florida$/);
  const stale = await listRosterChanges.run({ since: "2025-01-01", state: "FL" }, data, CTX);
  assert.equal(stale.next?.[0].tool, "get_state_summary");

  const doral = await getAgency.run({ slug: "doral-police-department-fl" }, data, CTX);
  assert.equal(doral.next?.[0].tool, "search_agencies");
  assert.deepEqual(doral.next?.[0].args, { county_fips: "12086", status: "all" });

  const one = await searchAgencies.run({ q: "dona ana" }, data, CTX);
  assert.deepEqual(one.next?.[0], { tool: "get_agency", args: { slug: "dona-ana-county-sheriffs-office-nm" }, why: "Doña Ana County Sheriff's Office (NM) is the only match" });

  const state = await getStateSummary.run({ abbr: "FL" }, data, CTX);
  assert.ok(state.next?.some((n) => n.tool === "search_agencies" && n.args.state === "FL"));

  const none = await exportDataset.run({}, data, CTX);
  assert.equal(none.next, undefined);
});

test("an empty search still answers data: [] after the envelope is compacted", async () => {
  const none = await searchAgencies.run({ state: "TX" }, data, CTX);
  assert.deepEqual(none.data, []);
  const env = assembleEnvelope(none, licenseBlock(data));
  assert.deepEqual(env.data, []);
  assert.equal(env.next, undefined);
  assert.ok(env.notes.includes("0 matching agencies; 0 on this page"));
  assert.equal(env.license.id, "CC-BY-4.0");
});

test("a list that is one field of the answer stays when it comes back empty", async () => {
  const none = await listNews.run({ state: "FL", q: "helicopter" }, withPool(), CTX);
  const env = assembleEnvelope(none, licenseBlock(data)) as { data: { articles?: unknown[]; by_language?: unknown } };
  assert.deepEqual(env.data.articles, []);
  assert.ok(env.data.by_language);
});

test("the finished envelope (entries and ledger included) is byte-identical across two equal calls", async () => {
  const { finishEnvelope } = await import("./server.ts");
  for (const tool of TOOLS) {
    const a = finishEnvelope(tool.name, SAMPLE_ARGS[tool.name], await tool.run(SAMPLE_ARGS[tool.name], data, CTX), data, CTX);
    const b = finishEnvelope(tool.name, SAMPLE_ARGS[tool.name], await tool.run(SAMPLE_ARGS[tool.name], data, CTX), data, CTX);
    assert.equal(JSON.stringify(a), JSON.stringify(b), `${tool.name} envelope deterministic`);
    assert.equal(a.ledger?.tool, tool.name);
    assert.equal(a.ledger?.commit, data.provenance.commit);
  }
});

test("download links come from the data origin, page links from the site origin", async () => {
  const ctx = { origin: "https://site.test", dataOrigin: "https://data.test" };
  const exp = await exportDataset.run({}, data, ctx);
  for (const f of (exp.data as { files: { url: string }[] }).files) assert.ok(f.url.startsWith("https://data.test/data/dist/"), f.url);
  const summary = await getStateSummary.run({ abbr: "FL" }, data, ctx);
  assert.ok((summary.data as { news_brief?: { page: string } }).news_brief?.page.startsWith("https://site.test/"));
});

test("get_state_summary answers without the brief, and says so, when the brief cannot be fetched", async () => {
  const broken = { ...data, news: async () => { throw new DataError("news/FL.json: HTTP 502"); } };
  const r = await getStateSummary.run({ abbr: "FL" }, broken, CTX);
  assert.equal((r.data as { news_brief?: unknown }).news_brief, undefined);
  assert.ok(r.notes?.some((n) => /news brief could not be fetched/.test(n)));
});

test("paged answers carry total: every match, not just the page", async () => {
  const all = await searchAgencies.run({ status: "all" }, data, CTX);
  assert.equal(all.total, all.data.length);
  const paged = await searchAgencies.run({ status: "all", limit: 1 }, data, CTX);
  assert.equal(paged.data.length, 1);
  assert.equal(paged.total, all.total);
  assert.ok(paged.next_cursor);
  const env = assembleEnvelope(paged, licenseBlock(data));
  assert.equal(env.total, all.total);
  const changes = await listRosterChanges.run({ since: "2020-01-01", limit: 1 }, data, CTX);
  assert.ok((changes.total ?? 0) >= 1);
  assert.equal(changes.total, (await listRosterChanges.run({ since: "2020-01-01" }, data, CTX)).data.changes.length);
});

test("an agency record links its page, cites 287(g) Watch first and says whose claim each field is", async () => {
  const r = await getAgency.run({ slug: "collier-county-sheriffs-office-fl" }, data, CTX);
  const d = r.data as { page: string; population?: number; field_sources: { fields: string[]; source: string }[] };
  assert.equal(d.page, `${CTX.origin}/en/agency/collier-county-sheriffs-office-fl`);
  assert.equal(r.sources[0].url, d.page);
  const sourceOf = (field: string) => d.field_sources.find((g) => g.fields.includes(field))?.source ?? "";
  assert.match(sourceOf("agency_type"), /^ICE's roster/);
  assert.match(sourceOf("signed_date"), /SIGNED date/);
  assert.match(sourceOf("lee"), /^FBI/);
  assert.match(sourceOf("first_seen_date"), /archive begins 2021-01-13/);
  // Only fields that are in the answer are listed, and full detail drops the population that lee repeats.
  assert.equal(d.population, undefined);
  assert.equal(sourceOf("population"), "");
  assert.equal(sourceOf("agreement"), "");
  const summary = await getAgency.run({ slug: "collier-county-sheriffs-office-fl", detail: "summary" }, data, CTX);
  const s = summary.data as { field_sources: { fields: string[]; source: string }[] };
  assert.equal(s.field_sources.some((g) => g.fields.includes("history")), false);
  const docs = await getAgency.run({ slug: "collier-county-sheriffs-office-fl", detail: "documents" }, data, CTX);
  assert.equal(docs.links?.some((l) => l.uri === d.page), false);
});

test("notes say what is missing: an unmatched county, partly extracted signers, where history begins", async () => {
  const r = await getAgency.run({ slug: "florida-department-of-corrections-fl" }, withStateAgency(data), CTX);
  const notes = r.notes ?? [];
  assert.ok(notes.some((n) => /ICE lists this state agency under "Mosquito County"/.test(n)));
  assert.ok(notes.some((n) => /not extracted, not unsigned/.test(n)));
  assert.ok(notes.some((n) => /history\[\] begins with the earliest archived roster snapshot \(2021-01-13\)/.test(n)));
  const d = r.data as { field_sources: { fields: string[]; source: string }[] };
  assert.match(d.field_sources.find((g) => g.fields.includes("agreement"))!.source, /ICPSR study 38771/);
  const collier = await getAgency.run({ slug: "collier-county-sheriffs-office-fl" }, data, CTX);
  assert.ok(collier.notes?.some((n) => /already on the roster then/.test(n)));
  assert.equal(collier.notes?.some((n) => /matches no single county/.test(n)), false);
});

test("an agency with no model or type from ICE answers, and says so", async () => {
  const odd = { ...data.active[0], slug: "odd-township-pd-fl", name: "Odd Township PD", models: [], primary_model: undefined, agency_type: undefined, lee: null, agreements: [], moa_url: undefined };
  const d = { ...data, active: [...data.active, odd], bySlug: new Map([...data.bySlug, [odd.slug, odd]]) };
  const r = await getAgency.run({ slug: odd.slug }, d, CTX);
  assert.ok(r.notes?.some((n) => /names no model we recognize/.test(n)));
  assert.ok(r.notes?.some((n) => /gave no agency type/.test(n)));
  const fl = await getStateSummary.run({ abbr: "FL" }, d, CTX);
  assert.equal(Object.keys(fl.data.by_type).includes("undefined"), false);
  const rows = await searchAgencies.run({ state: "FL", agency_type: "County" }, d, CTX);
  assert.equal(rows.data.some((x) => x.slug === odd.slug), false);
});

test("search and change rows carry the agency page; a one-state answer cites that state's page first", async () => {
  const fl = await searchAgencies.run({ state: "FL" }, data, CTX);
  assert.ok(fl.data.every((r) => r.page === `${CTX.origin}/en/agency/${r.slug}`));
  assert.equal(fl.sources[0].url, `${CTX.origin}/en/state/fl`);
  const all = await searchAgencies.run({ status: "all" }, data, CTX);
  assert.equal(all.sources[0].url, CTX.origin);
  const changes = await listRosterChanges.run({ since: "2020-01-01" }, data, CTX);
  assert.ok(changes.data.changes.every((c) => c.page.endsWith(`/en/agency/${c.slug}`)));
});

test("the state summary explains a coverage count that differs from active and flags a brief older than the roster", async () => {
  const fl = await getStateSummary.run({ abbr: "FL" }, data, CTX);
  assert.equal(fl.data.page, `${CTX.origin}/en/state/fl`);
  assert.equal(fl.sources[0].url, fl.data.page);
  assert.ok(fl.notes?.some((n) => /coverage\.participating \(264\) counts only county and municipal agencies/.test(n)));
  // The fixture brief was built 2026-09-15; Doral's last history event is 2025-10-01 and Old Town left 2025-10-20.
  assert.equal(fl.notes?.some((n) => /before the latest roster change/.test(n)), false);
  const later = withStateAgency(data);
  later.active = later.active.map((a) => (a.slug === "florida-department-of-corrections-fl" ? { ...a, history: [{ date: "2026-10-02", added: ["Warrant Service Officer"], removed: [] }] } : a));
  const stale = await getStateSummary.run({ abbr: "FL" }, later, CTX);
  assert.ok(stale.notes?.some((n) => /built 2026-09-15, before the latest roster change in Florida \(2026-10-02\)/.test(n)));
});

test("the ledger names the state's own brief file and build date, not the news index", async () => {
  const { finishEnvelope } = await import("./server.ts");
  const withIndex = { ...data, provenance: { ...data.provenance, datasets: { ...data.provenance.datasets, news: { file: "news/index.json", sha256: "idx", bytes: 1, records: 53, as_of: "2026-11-17", sources: [], license: data.provenance.datasets.agencies_csv.license } } } };
  const env = finishEnvelope("get_state_summary", { abbr: "FL" }, await getStateSummary.run({ abbr: "FL" }, withIndex, CTX), withIndex, CTX);
  assert.deepEqual(env.ledger?.datasets.news, { file: "news/FL.json", as_of: "2026-09-15", sha256: "feed" });
  assert.equal(env.as_of.news, "2026-09-15");
});

test("a state summary sets the state's figures against the whole roster, computed, and says to lead with them", async () => {
  const r = await getStateSummary.run({ abbr: "FL" }, data, CTX);
  assert.deepEqual(r.data.national, {
    active: 4,
    share_of_active: 0.75,
    rank: 1,
    states_and_territories_with_agreements: 2,
    primary_model_share: { "Task Force Model": { state: 0.667, national: 0.75 }, "Jail Enforcement Model": { state: 0.333, national: 0.25 } },
    coverage_pct: 0.793,
    ice_records: { detainers: { total: 150, share: 0.8 }, arrests: { total: 60, share: 1 } },
  });
  assert.equal((await getStateSummary.run({ abbr: "NM" }, data, CTX)).data.national.rank, 2);
  // A state with no agreements is unranked, not "3 of 2" (#491).
  const ca = await getStateSummary.run({ abbr: "TX" }, data, CTX);
  assert.equal(ca.data.national.rank, null);
  assert.ok(ca.notes?.some((n) => /Texas has no active agencies on the roster, so it is unranked; 2 states and territories have any\. Do not give it a rank/.test(n)));
  assert.ok(!ca.notes?.some((n) => /ranking \d/.test(n)));
  assert.ok(r.notes?.some((n) => /^Lead with these figures.*Florida has 3 of the 4 active agencies on the roster \(75\.0%\), ranking 1 of the 2/.test(n)));
  const { instructions } = await import("./server.ts");
  assert.match(instructions(CTX.origin), /Lead with the data\. Open with the roster figures.*Press coverage comes after/);
});

test("a region people name resolves to 287(g) Watch's list of counties, with counts against the state and the nation", async () => {
  const south = await searchAgencies.run({ q: "South Florida" }, data, CTX);
  assert.deepEqual(south.data.map((r) => r.slug), ["doral-police-department-fl", "doral-police-department-fl-1"]);
  assert.ok(south.notes?.some((n) => n.startsWith("South Florida here means Miami-Dade County, Broward County, Palm Beach County, Monroe County, Florida")));
  assert.ok(south.notes?.some((n) => /^2 active agencies in South Florida as of .*: 66\.7% of Florida's 3 and 50\.0% of 4 nationwide\. By county: Miami-Dade County 2, Broward County 0/.test(n)));
  assert.ok(south.next?.some((n) => n.args.county_fips === "12086"));
  assert.equal((await searchAgencies.run({ q: "sur de la Florida" }, data, CTX)).total, 2);
  assert.ok((await searchAgencies.run({ q: "the Keys" }, data, CTX)).notes?.some((n) => /^Florida Keys here means Monroe County/.test(n)));
  assert.deepEqual((await searchAgencies.run({ q: "near Naples, FL" }, data, CTX)).data.map((r) => r.slug), ["collier-county-sheriffs-office-fl"]);
  for (const q of ["the south side of Naples, FL", "downtown Naples, FL", "el lado norte de Naples, FL"]) {
    const part = await searchAgencies.run({ q }, data, CTX);
    assert.deepEqual(part.data.map((r) => r.slug), ["collier-county-sheriffs-office-fl"], q);
    assert.ok(part.notes?.some((n) => /is part of Naples\. The roster has no neighborhoods, so this covers all of Naples/.test(n)), q);
  }
  assert.ok(!(await searchAgencies.run({ q: "South Florida" }, data, CTX)).notes?.some((n) => /is part of/.test(n)), "a region named for a direction is not a part of a place");
  const nv = { ...data, stateNames: { ...data.stateNames, NV: "Nevada" } };
  assert.ok((await searchAgencies.run({ q: "Las Vegas area" }, nv, CTX)).notes?.some((n) => /^Las Vegas metro area here means Clark County, Nevada\./.test(n)));
  assert.ok((await searchAgencies.run({ q: "southern Nevada" }, nv, CTX)).notes?.some((n) => /^Southern Nevada here means Clark County, Nye County, Lincoln County, Esmeralda County/.test(n)));
  const metro = await searchAgencies.run({ q: "Las Vegas area" }, nv, CTX);
  assert.ok(metro.next?.some((n) => n.args.q === "Southern Nevada" && /Clark County, Nye County, Lincoln County, Esmeralda County\) is wider$/.test(n.why)));
  assert.ok(!(await searchAgencies.run({ q: "Las Vegas, NV" }, nv, CTX)).notes?.some((n) => / here means /.test(n)), "the city stays the city");
  assert.ok((await searchAgencies.run({ q: "Little Havana" }, data, CTX)).notes?.some((n) => /neighborhood or another informal name, search the city or county it is in/.test(n)));
  assert.deepEqual((await searchAgencies.run({ q: "the Southwest Florida region" }, data, CTX)).data.map((r) => r.slug), ["collier-county-sheriffs-office-fl"]);
  const withState = await searchAgencies.run({ q: "South Florida" }, withStateAgency(data), CTX);
  assert.ok(withState.notes?.some((n) => /^1 Florida state agency works statewide, including in South Florida/.test(n)));
  assert.ok(!(await searchAgencies.run({ q: "Miami" }, data, CTX)).notes?.some((n) => / here means /.test(n)));
  const undefinedRegion = await searchAgencies.run({ q: "northern New Mexico" }, data, CTX);
  assert.ok(undefinedRegion.notes?.some((n) => /^"northern New Mexico" is not a region 287\(g\) Watch defines\. .*county_fips/.test(n)));
  const prefix: Record<string, string> = { CA: "06", FL: "12", NV: "32", TX: "48" };
  for (const r of REGIONS) for (const f of r.counties) {
    assert.equal(f.slice(0, 2), prefix[r.state], `${r.name} ${f}`);
    assert.notEqual(countyName(f), f, `${r.name} ${f} is a county in the Census list`);
  }
});

test("a ZIP code finds the agencies that police it, by its cities and counties; a name finds the agencies whose agreement prints it (#438)", async () => {
  const zipLookup = async () => ({
    source: { title: "ZCTA relationship files", url: "https://www.census.gov/", publisher: "U.S. Census Bureau", vintage: "2020" },
    zips: { "34102": [[["12021", 100]], [["Naples", 100]]] as [string, number][][], "33010": [[["12086", 100]], [["Hialeah", 100]]] as [string, number][][] },
  });
  const d = { ...data, zipLookup } as unknown as typeof data;
  const naples = await searchAgencies.run({ q: "34102" }, d, CTX);
  assert.deepEqual(naples.data.map((r) => r.slug), ["collier-county-sheriffs-office-fl"]);
  assert.ok(naples.notes?.some((n) => /^ZIP 34102, as the Census Bureau maps it, lies in Collier County \(100% of its land\), Florida, and takes in Naples \(100%\)/.test(n)));
  const hialeah = await searchAgencies.run({ q: "ZIP 33010" }, d, CTX);
  assert.equal(hialeah.total, 0, "Doral's police are in the county but do not police Hialeah");
  assert.ok(hialeah.notes?.some((n) => /^No active agency that polices ZIP 33010 is on ICE's roster as of .*none named for Hialeah, and no county-level agency in Miami-Dade County/.test(n)));
  assert.ok((await searchAgencies.run({ q: "00000" }, d, CTX)).notes?.some((n) => /not a ZIP code area/.test(n)));
  assert.ok((await searchAgencies.run({ q: "34102" }, data, CTX)).notes?.some((n) => /ZIP code is not part of this build/.test(n)));

  const signer = await searchAgencies.run({ q: "Kevin Rambosk" }, data, CTX);
  assert.deepEqual(signer.data.map((r) => [r.slug, r.named_in_agreement]), [["collier-county-sheriffs-office-fl", { name: "Kevin Rambosk", role: "signed the agreement for the agency" }]]);
  assert.ok(signer.notes?.some((n) => /dates from the signing/.test(n)));
  assert.ok((await searchAgencies.run({ q: "Grady Judd" }, data, CTX)).notes?.some((n) => /names are on file only where the agreement PDF could be read/.test(n)));
  assert.equal((await searchAgencies.run({ q: "Rambosk" }, data, CTX)).total, 0, "one word is not matched as a name");
});

test("a 2026 sheriff candidate is found by name, with the result and whether they signed; an office off the roster is said so (#443)", async () => {
  const race = (slug: string | null, name: string | null, candidates: { name: string; status: string; signed_moa: boolean }[]) => ({
    election: { status: "decided", date: "2026-11-03" },
    candidates: { contest_date: "2026-11-03", source: { title: "Florida Division of Elections", url: "https://dos.fl.gov/elections/" }, candidates: candidates.map((c) => ({ party: null, ...c })) },
    office: slug && name ? { slug, name } : null,
  });
  const elections = async () => ({
    counties: {
      "12021": race("collier-county-sheriffs-office-fl", "Collier County Sheriff's Office", [{ name: "Kevin Rambosk", status: "winner", signed_moa: true }, { name: "Jane Roe", status: "defeated", signed_moa: false }]),
      "12086": race(null, null, [{ name: "Sam Hill", status: "unopposed", signed_moa: false }]),
    },
  });
  const d = { ...data, elections } as unknown as typeof data;
  const both = await searchAgencies.run({ q: "Kevin Rambosk" }, d, CTX);
  assert.deepEqual(both.data.map((r) => [r.named_in_agreement?.role, r.sheriff_candidate]), [["signed the agreement for the agency", { name: "Kevin Rambosk", result: "won the 2026 sheriff election", signed_agreement: true, election_date: "2026-11-03" }]]);
  const loser = await searchAgencies.run({ q: "Jane Roe" }, d, CTX);
  assert.deepEqual(loser.data.map((r) => [r.slug, r.sheriff_candidate?.result, r.named_in_agreement]), [["collier-county-sheriffs-office-fl", "lost the 2026 sheriff election", undefined]]);
  assert.ok(loser.notes?.some((n) => /2026 sheriff candidate .* covers 2026 races only/.test(n)));
  assert.ok(loser.sources.some((x) => x.url === "https://dos.fl.gov/elections/"));
  const off = await searchAgencies.run({ q: "Sam Hill" }, d, CTX);
  assert.equal(off.total, 0);
  assert.ok(off.notes?.some((n) => /^Sam Hill was a 2026 candidate for the Miami-Dade County sheriff's office, FL \(ran unopposed in 2026\)\. That office is not on ICE's 287\(g\) roster/.test(n)));
  assert.equal((await searchAgencies.run({ q: "Nobody Known" }, d, CTX)).total, 0);
});

test("a sitting sheriff from a state association's directory is found by name and shown on the agency; a disagreeing 2026 winner is flagged both ways (#446)", async () => {
  const sheriff = (county_fips: string, county: string, name: string, note?: string) => ({ state: "FL", county, county_fips, name, ...(note ? { note } : {}), source_url: "https://example.org/fl-sheriffs", retrieved: "2026-11-22" });
  const currentSheriffs = async () => ({
    built: "2026-11-22",
    states: { FL: { title: "Florida Sheriffs Association directory", publisher: "Florida Sheriffs Association", url: "https://example.org/fl-sheriffs", retrieved: "2026-11-22", count: 2 } },
    sheriffs: [sheriff("12021", "Collier County", "Pat Old"), sheriff("12086", "Miami-Dade County", "Rosie Cordero-Stutz", "interim")],
  });
  const elections = async () => ({
    counties: { "12021": { election: { status: "decided", date: "2026-11-03" }, candidates: { contest_date: "2026-11-03", source: { title: "Florida Division of Elections", url: "https://dos.fl.gov/elections/" }, candidates: [{ name: "Jane New", party: null, status: "winner", signed_moa: false }] }, office: { slug: "collier-county-sheriffs-office-fl", name: "Collier County Sheriff's Office" } } },
  });
  const d = { ...data, currentSheriffs, elections } as unknown as typeof data;

  const old = await searchAgencies.run({ q: "Pat Old" }, d, CTX);
  assert.deepEqual(old.data.map((r) => [r.slug, r.listed_sheriff?.name, r.listed_sheriff?.as_of]), [["collier-county-sheriffs-office-fl", "Pat Old", "2026-11-22"]]);
  assert.ok(old.notes?.some((n) => /^For Collier County, FL, the Florida Sheriffs Association lists Pat Old .* but Jane New won the 2026-11-03 election/.test(n)));
  assert.ok(old.sources.some((x) => x.url === "https://example.org/fl-sheriffs"));
  const winner = await searchAgencies.run({ q: "Jane New" }, d, CTX);
  assert.ok(winner.notes?.some((n) => /^Jane New won the 2026 sheriff election for Collier County, FL, but the Florida Sheriffs Association still lists Pat Old/.test(n)));
  const off = await searchAgencies.run({ q: "Rosie Cordero-Stutz" }, d, CTX);
  assert.ok(off.notes?.some((n) => /^Rosie Cordero-Stutz is the sheriff of Miami-Dade County, FL \(interim\), per the Florida Sheriffs Association, read 2026-11-22\. That county's sheriff's office is not on ICE's 287\(g\) roster/.test(n)));

  const agency = await getAgency.run({ slug: "collier-county-sheriffs-office-fl" }, d, CTX);
  const listed = (agency.data as { listed_sheriff?: { name: string; as_of: string; source: { publisher: string; url: string }; check: string } }).listed_sheriff;
  assert.deepEqual([listed?.name, listed?.as_of, listed?.source.publisher, listed?.source.url], ["Pat Old", "2026-11-22", "Florida Sheriffs Association", "https://example.org/fl-sheriffs"]);
  assert.match(listed!.check, /^Listed by the Florida Sheriffs Association as of 2026-11-22.*confirm with the county or the sheriff's office/);
  assert.ok(agency.notes?.some((n) => /^listed_sheriff is the sheriff the Florida Sheriffs Association lists for Collier County, as of 2026-11-22.*agreement's signer may be an earlier sheriff/.test(n)));
  assert.ok(agency.notes?.some((n) => /Jane New won the 2026 sheriff election here/.test(n)));
  assert.equal(((await getAgency.run({ slug: "collier-county-sheriffs-office-fl" }, data, CTX)).data as { listed_sheriff?: unknown }).listed_sheriff, undefined);
});

// The connector directory's terms: a tool description says what its tool does, with no
// instructions about model behavior or other tools (#496). That guidance lives in the
// instructions, the notes and next[].
test("tool and parameter descriptions name no other tool and give the model no orders", () => {
  const names = TOOLS.map((t) => t.name);
  for (const t of TOOLS) {
    const texts = [t.description, ...Object.values((t.inputSchema.properties ?? {}) as Record<string, { description?: string }>).map((p) => p.description ?? "")];
    for (const text of texts) {
      assert.deepEqual(names.filter((n) => n !== t.name && text.includes(n)), [], `${t.name}: ${text}`);
      assert.doesNotMatch(text, /\b(Use it|Give the|quote it|say the|look at both|lead an answer)\b/, `${t.name}: ${text}`);
      assert.match(text, /^[\x20-\x7e]*$/, `${t.name}: only plain printable text`);
    }
  }
});

test("the instructions name the site, ask for ICE's labels to be reported as ICE's, and hold back unasked web searches", async () => {
  const { instructions } = await import("./server.ts");
  const text = instructions(CTX.origin);
  assert.ok(text.includes(CTX.origin));
  assert.match(text, /Recovered Factory/);
  assert.match(text, /ICE lists it as a municipality/);
  assert.match(text, /Answer from these results first.*If you search, be careful.*prefer claims you can trace.*Spanish as well as English/);
  assert.ok(text.length < 4500, `instructions are ${text.length} chars`);
});

test("a row 287(g) Watch corrected says so: the field is ours, ICE's value is given, and search rows carry the flag", async () => {
  const fixed = { ...data.active[0], slug: "yoakum-police-department-fl", name: "Yoakum Police Department", agency_type: "Municipality", county: "Lavaca County", roster_corrections: [{ field: "agency_type" as const, ice: "County" }, { field: "county" as const, ice: "Yoakum County" }] };
  const d = { ...data, active: [...data.active, fixed], bySlug: new Map([...data.bySlug, [fixed.slug, fixed]]) };
  const r = await getAgency.run({ slug: fixed.slug }, d, CTX);
  const rec = r.data as { roster_corrections: unknown[]; field_sources: { fields: string[]; source: string }[] };
  assert.equal(rec.roster_corrections.length, 2);
  const sourceOf = (field: string) => rec.field_sources.find((g) => g.fields.includes(field))?.source ?? "";
  assert.match(sourceOf("county"), /287\(g\) Watch's correction\. ICE's roster says "Yoakum County"/);
  assert.match(sourceOf("agency_type"), /ICE's roster says "County"/);
  assert.match(sourceOf("name"), /^ICE's roster/);
  assert.ok(r.notes?.some((n) => /corrected county: ICE's roster says "Yoakum County", and this record says "Lavaca County"/.test(n)));
  const rows = await searchAgencies.run({ q: "yoakum" }, d, CTX);
  assert.equal(rows.data[0].roster_corrections?.length, 2);
  const plain = await searchAgencies.run({ q: "collier" }, d, CTX);
  assert.equal("roster_corrections" in JSON.parse(JSON.stringify(plain.data[0])), false);
});

test("the point of contact is returned with its caveat: named at signing, may have left", async () => {
  const r = await getAgency.run({ slug: "collier-county-sheriffs-office-fl", detail: "summary" }, data, CTX);
  const rec = r.data as { moa_poc_name: string; field_sources: { fields: string[]; source: string }[] };
  assert.equal(rec.moa_poc_name, "Jane Doe");
  assert.match(rec.field_sources.find((g) => g.fields.includes("moa_poc_name"))!.source, /may have left since/);
  assert.ok(r.notes?.some((n) => /point of contact the agency named in its agreement \(June 9, 2020\).*may no longer be with the agency/.test(n)));
  const doral = await getAgency.run({ slug: "doral-police-department-fl" }, data, CTX);
  assert.equal(doral.notes?.some((n) => /moa_poc_name/.test(n)), false);
});

test("every result carries the about notice, and the instructions ask for it once, at the top of the first answer (#473)", async () => {
  const { instructions, finishEnvelope } = await import("./server.ts");
  const { getEntry } = await import("./entries.ts");
  assert.match(instructions(CTX.origin), /about notice: pass it on once per conversation, at the top of your first answer/);
  const tool = TOOLS[0];
  const env = finishEnvelope(tool.name, SAMPLE_ARGS[tool.name], await tool.run(SAMPLE_ARGS[tool.name], data, CTX), data, CTX);
  assert.match(env.about ?? "", /civic data project of Recovered Factory.*https:\/\/recoveredfactory\.net\/en\/support.*davideads@recoveredfactory\.net.*check your work/);
  const about = await getEntry.run({ id: "about" }, data, CTX);
  assert.equal(about.data.support, "https://recoveredfactory.net/en/support");
});

test("a city name finds the agencies in its county, marked as such, in one call", async () => {
  const naples = await searchAgencies.run({ q: "Naples, FL" }, data, CTX);
  assert.deepEqual(naples.data.map((r) => [r.slug, r.in_county_of]), [["collier-county-sheriffs-office-fl", "Naples city, FL"]]);
  assert.ok(naples.notes?.some((n) => /^Read "Naples, FL" as Naples in Florida/.test(n)));
  assert.ok(naples.notes?.some((n) => /Naples city, FL \(Collier County\)/.test(n)));
  assert.ok(naples.notes?.some((n) => /^Agencies whose area takes in Naples: the county-level agency of Collier County: Collier County Sheriff's Office.*Lead with it$/.test(n)));
  assert.ok(naples.sources.some((s) => s.publisher === "U.S. Census Bureau"));
  // An agency phrase that finds nothing by name still gets the county.
  const police = await searchAgencies.run({ q: "Naples police", state: "FL" }, data, CTX);
  assert.equal(police.data[0]?.in_county_of, "Naples city, FL");
  // One that finds its agency is not padded with the rest of the county.
  const doral = await searchAgencies.run({ q: "Doral police" }, data, CTX);
  assert.equal(doral.data.every((r) => r.in_county_of === undefined), true);
  // The real files carry county: null on some rows; the county match must not trip on it.
  const nulled = { ...data, terminated: [...data.terminated, { ...data.terminated[0], slug: "nowhere-pd-fl", name: "Nowhere PD", county: null as unknown as undefined, county_fips: null }] };
  assert.equal((await searchAgencies.run({ q: "Naples, FL", status: "all" }, nulled, CTX)).total, 1);
  // The found agency's county is offered as the follow-up instead.
  assert.ok(doral.next === undefined || doral.next.every((n) => n.tool !== "get_agency"), "two Doral rows, so no single-agency follow-up");
  const collier = await searchAgencies.run({ q: "Collier County Sheriff" }, { ...data, active: [...data.active, { ...data.active[0], slug: "naples-police-department-fl", name: "Naples Police Department", agency_type: "Municipality" }] }, CTX);
  assert.equal(collier.total, 1);
  assert.ok(collier.next?.some((n) => n.tool === "search_agencies" && n.args.county_fips === "12021" && /1 other active agency in Collier County, FL/.test(n.why)));
  // A row with no county column is placed by the county in its name; one with neither is named in a note.
  const bare = { ...data, active: [...data.active, { ...data.active[0], slug: "collier-county-jail-fl", name: "Collier County Jail", county: undefined, county_fips: null }, { ...data.active[0], slug: "marco-pd-fl", name: "Marco PD", agency_type: "Municipality", county: "#NA", county_fips: null }] };
  const viaName = await searchAgencies.run({ q: "Naples, FL" }, bare, CTX);
  assert.ok(viaName.data.some((r) => r.slug === "collier-county-jail-fl" && r.in_county_of === "Naples city, FL"));
  assert.ok(viaName.notes?.some((n) => /no county on ICE's roster that can be matched.*: .*Marco PD/.test(n)));
  // A row matched by name carries no in_county_of.
  const miami = await searchAgencies.run({ q: "Miami", state: "FL" }, data, CTX);
  assert.equal(miami.data.length, 2);
  assert.equal(miami.data.every((r) => r.in_county_of === undefined), true);
});

test("for a community, the agencies that police it come first, and other towns in its county are marked as not policing it", async () => {
  const sheriff = { ...data.active[0], slug: "miami-dade-sheriffs-office-fl", name: "Miami-Dade Sheriff's Office", county: "Miami-Dade County", county_fips: "12086", agency_type: "County" };
  const d = { ...data, active: [...data.active, sheriff] };
  const kendall = await searchAgencies.run({ q: "Kendall, FL" }, d, CTX);
  assert.deepEqual(kendall.data.map((r) => r.slug), ["miami-dade-sheriffs-office-fl", "doral-police-department-fl", "doral-police-department-fl-1"]);
  assert.ok(kendall.notes?.some((n) => /^Kendall is not a city: .*unincorporated community, so the county sheriff polices it/.test(n)));
  assert.ok(kendall.notes?.some((n) => /^The other 2 rows are local departments elsewhere in Miami-Dade County.*do not police Kendall/.test(n)));
  const county = await searchAgencies.run({ q: "Miami-Dade" }, d, CTX);
  assert.ok(!county.notes?.some((n) => /do not police/.test(n)), "a county asked about owns all its agencies");
});

test("a place with no agency gets a dated no that names the county and what a no leaves out", async () => {
  const kw = await searchAgencies.run({ q: "Key West", state: "FL" }, data, CTX);
  assert.equal(kw.total, 0);
  assert.ok(kw.notes?.some((n) => /No active local or county agency on ICE's roster as of 2026-11-10 has Key West in its name or is listed in Monroe County, FL.*not the same as no cooperation with ICE/.test(n)));
  assert.ok(kw.sources.some((s) => /287\(g\) Watch: Florida/.test(s.title)));
  assert.ok(kw.next?.some((n) => n.tool === "get_state_summary" && n.args.abbr === "FL"));
  const nowhere = await searchAgencies.run({ q: "Zzyzx Junction" }, data, CTX);
  assert.ok(nowhere.notes?.some((n) => /is not a city, town or county name in the Census Bureau's lists/.test(n)));
  // A terminated match is offered when the default active search comes back empty.
  const old = await searchAgencies.run({ q: "Old Town" }, data, CTX);
  assert.equal(old.total, 0);
  assert.ok(old.next?.some((n) => n.tool === "search_agencies" && n.args.status === "all" && /1 terminated agency also matches/.test(n.why)));
  const { finishEnvelope } = await import("./server.ts");
  const env = finishEnvelope("search_agencies", { q: "Key West", state: "FL" }, kw, data, CTX);
  assert.ok(env.entries?.some((e) => e.id === "outside_sources"));
});

test("a name shared by many counties is not guessed at: the answer asks for a state", async () => {
  const r = await searchAgencies.run({ q: "Springfield" }, data, CTX);
  assert.equal(r.total, 0);
  assert.ok(r.notes?.some((n) => /"Springfield" is a place in \d+ states: .*add state to get every agency in the place's county/.test(n)));
  assert.ok(r.notes?.some((n) => /The place's county was not checked, because the name fits more than one place/.test(n)));
  // Two cities with one name in one state, and same-named townships, are different places: the answer lists them with their FIPS codes.
  const reno = await searchAgencies.run({ q: "Reno", state: "TX" }, data, CTX);
  assert.ok(reno.notes?.some((n) => /"Reno" is more than one place in Texas: .*county_fips 48277.*search again with the county_fips/.test(n)));
  const twp = await searchAgencies.run({ q: "Washington Township", state: "PA" }, { ...data, stateNames: { ...data.stateNames, PA: "Pennsylvania" } }, CTX);
  assert.ok(twp.notes?.some((n) => /is more than one place in Pennsylvania: Washington township \(/.test(n)));
  // One city spread over several counties is one place: all its counties are checked.
  const nyc = await searchAgencies.run({ q: "New York, NY" }, { ...data, stateNames: { ...data.stateNames, NY: "New York" } }, CTX);
  assert.ok(nyc.notes?.some((n) => /is listed in Bronx County, NY or Kings County, NY or New York County, NY or Queens County, NY or Richmond County, NY/.test(n)));
  const { findPlaces } = await import("./places.ts");
  assert.deepEqual(findPlaces("St Louis", "MO").map((h) => h.county_fips).sort(), ["29189", "29510"]);
  assert.deepEqual(findPlaces("Saint Louis", "MO").map((h) => h.county_fips).sort(), ["29189", "29510"]);
  assert.equal(findPlaces("Nashville", "TN")[0].county, "Davidson County");
  assert.equal(findPlaces("City of Las Vegas", "NV")[0].county_fips, "32003");
  assert.equal(findPlaces("Carson City", "NV")[0].county_fips, "32510");
  // A township is offered only when nothing else has the name, or when asked for.
  assert.equal(findPlaces("Washington", "PA").every((h) => h.kind !== "township"), true);
  assert.equal(findPlaces("Washington Township", "PA").every((h) => h.kind === "township"), true);
});

test("get_entry takes any id, so a cached tool list cannot refuse a new entry", async () => {
  const { getEntry } = await import("./entries.ts");
  const schema = getEntry.inputSchema as { properties: { id: { enum?: string[] } } };
  assert.equal(schema.properties.id.enum, undefined);
  await assert.rejects(async () => getEntry.run({ id: "nope" }, data, CTX), /no entry "nope"; one of model_tfm/);
});

test("a stale brief's prose is withheld and its dated citations are kept", async () => {
  const articles = [
    { Title: "Sheriff signs with ICE", Link: "https://news.example.com/a", Publication: "Example News", Date: "2026-05-02T00:00:00" },
    { Title: "Not cited", Link: "https://news.example.com/z", Publication: "Example News", Date: "2026-01-01T00:00:00" },
  ];
  const summary_html = '<p>One <a href="https://news.example.com/a">signed</a>, and <a href="https://other.example.org/b">a suit followed</a>. Again: <a href="https://news.example.com/a">signed</a>.</p>';
  const brief = (built_at: string) => ({ abbr: "FL", state: "Florida", built_at, en: { tldr_html: "<p>Florida has 2 agencies.</p>", summary_html }, es: { tldr_html: "<p>Florida tiene 2.</p>", summary_html }, internal: { relevant_articles: articles } });
  const withBrief = (built_at: string) => ({ ...data, news: async () => ({ brief: brief(built_at), file: "news/FL.json", sha256: "feed" }) });

  const fresh = await getStateSummary.run({ abbr: "FL" }, withBrief("2026-10-25T00:00:00Z"), CTX);
  assert.equal(fresh.data.news_brief?.tldr, "Florida has 2 agencies.");
  assert.equal(fresh.data.news_brief?.withheld, undefined);
  assert.deepEqual(fresh.data.news_brief?.cited, [
    { title: "Sheriff signs with ICE", url: "https://news.example.com/a", publisher: "Example News", date: "2026-05-02" },
    { title: "a suit followed", url: "https://other.example.org/b", publisher: "other.example.org", date: undefined },
  ]);

  // Older than the 90-day limit.
  const old = await getStateSummary.run({ abbr: "FL" }, withBrief("2026-07-27T00:00:00Z"), CTX);
  assert.equal(old.data.news_brief?.tldr, undefined);
  assert.match(old.data.news_brief!.withheld!, /^Built 2026-07-27, 106 days before the roster snapshot/);
  assert.equal(old.data.news_brief?.cited?.length, 2);
  assert.ok(old.notes?.some((n) => /news brief for Florida is not returned: built 2026-07-27/.test(n)));
  assert.equal(old.as_of.news, "2026-07-27");

  // Younger than the limit, but a roster change came after it.
  const overtaken = await getStateSummary.run({ abbr: "FL" }, withBrief("2025-10-10T00:00:00Z"), CTX);
  assert.match(overtaken.data.news_brief!.withheld!, /before the latest roster change in Florida \(2025-10-20\)/);
});

test("the instructions point Spanish speakers at the Spanish pages and brief", async () => {
  const { instructions } = await import("./server.ts");
  assert.match(instructions(CTX.origin), /If the person writes in Spanish, answer in Spanish\. Pass lang: es to every tool.*point at the Spanish pages/);
});

// One more agency on the fixture roster, shaped like the Collier County record.
function agency(over: Partial<AgencyRecord> & { slug: string; name: string; state: string }): AgencyRecord {
  const signed = over.signed_date ?? "2026-02-01";
  return { ...data.active[0], county: undefined, county_fips: undefined, agency_type: "County", models: ["Task Force Model"], primary_model: "Task Force Model", signed_date: signed, first_seen_date: signed, history: [{ date: signed, added: ["Task Force Model"], removed: [] }], roster_corrections: undefined, ...over } as AgencyRecord;
}
function withAgencies(extra: AgencyRecord[], stateNames: Record<string, string> = {}): McpData {
  return { ...data, active: [...data.active, ...extra], bySlug: new Map([...data.bySlug, ...extra.map((a): [string, AgencyRecord] => [a.slug, a])]), stateNames: { ...data.stateNames, ...stateNames } };
}

test("a city wins over a county of the same name elsewhere in its state, and the county is offered as a follow-up", async () => {
  const d = withAgencies([
    agency({ slug: "austin-county-sheriffs-office-tx", name: "Austin County Sheriff's Office", state: "TX", county: "Austin County", county_fips: "48015" }),
    agency({ slug: "sealy-police-department-tx", name: "Sealy Police Department", state: "TX", county: "Austin County", county_fips: "48015", agency_type: "Municipality" }),
    agency({ slug: "hays-county-sheriffs-office-tx", name: "Hays County Sheriff's Office", state: "TX", county: "Hays County", county_fips: "48209" }),
  ]);
  const city = await searchAgencies.run({ q: "Austin, TX" }, d, CTX);
  assert.deepEqual(city.data.map((r) => r.slug), ["hays-county-sheriffs-office-tx"]);
  assert.equal(city.data[0].in_county_of, "Austin city, TX");
  assert.ok(city.notes?.some((n) => /Austin County, TX is a different place from Austin city and is left out; it has 2 active agencies/.test(n)));
  assert.ok(city.next?.some((n) => n.tool === "search_agencies" && n.args.county_fips === "48015" && /separate county with 2 active agencies/.test(n.why)));
  // Saying county asks for the county.
  const county = await searchAgencies.run({ q: "Austin County, TX" }, d, CTX);
  assert.deepEqual(county.data.map((r) => r.slug), ["austin-county-sheriffs-office-tx", "sealy-police-department-tx"]);
});

test("an everyday name finds the place the Census lists under another name", async () => {
  const d = withAgencies([agency({ slug: "ada-county-sheriffs-office-id", name: "Ada County Sheriff's Office", state: "ID", county: "Ada County", county_fips: "16001" })], { ID: "Idaho", NV: "Nevada" });
  const boise = await searchAgencies.run({ q: "Boise" }, d, CTX);
  assert.deepEqual(boise.data.map((r) => [r.slug, r.in_county_of]), [["ada-county-sheriffs-office-id", "Boise City city, ID"]]);
  assert.ok(boise.notes?.some((n) => /Boise County, ID is a different place from Boise City city/.test(n)));
  const vegas = await searchAgencies.run({ q: "vegas" }, d, CTX);
  assert.ok(vegas.notes?.some((n) => /No active local or county agency.*listed in Clark County, NV/.test(n)));
});

test("a misspelled place is read as the one close name, and several close names are listed, not guessed", async () => {
  const one = await searchAgencies.run({ q: "Key Wst", state: "FL" }, data, CTX);
  assert.ok(one.notes?.some((n) => /"Key Wst" is not a name in the Census Bureau's lists for Florida\. Read as the closest one, Key West city, FL \(Monroe County\); say so/.test(n)));
  assert.ok(one.notes?.some((n) => /listed in Monroe County, FL/.test(n)));
  const d = withAgencies([], { PA: "Pennsylvania" });
  const several = await searchAgencies.run({ q: "Pittsburg, PA" }, d, CTX);
  assert.equal(several.total, 0);
  assert.ok(several.notes?.some((n) => /The closest: Pittsburgh city, PA \(Allegheny County\), county_fips 42003; West Pittsburg CDP, PA.*No place was checked/.test(n)));
  assert.ok(several.next?.some((n) => n.tool === "search_agencies" && n.args.county_fips === "42003"));
  // A phrase that already finds an agency by name is not second-guessed.
  const named = await searchAgencies.run({ q: "Old Town", status: "all" }, data, CTX);
  assert.equal(named.total, 1);
  assert.equal(named.notes?.some((n) => /closest/.test(n)), false);
});

test("a statewide agency is not listed as being in the county of its headquarters", async () => {
  const hq = agency({ slug: "florida-highway-patrol-fl", name: "Florida Highway Patrol", state: "FL", county: "Miami-Dade County", county_fips: "12086", agency_type: "State Agency" });
  const sheriff = agency({ slug: "miami-dade-sheriffs-office-fl", name: "Miami-Dade Sheriff's Office", state: "FL", county: "Miami-Dade County", county_fips: "12086" });
  const r = await searchAgencies.run({ q: "Doral", state: "FL" }, withAgencies([hq, sheriff]), CTX);
  assert.equal(r.data.some((x) => x.slug === hq.slug), false);
  assert.ok(r.data.some((x) => x.slug === sheriff.slug && x.in_county_of === "Doral city, FL"));
  assert.ok(r.next?.some((n) => n.tool === "search_agencies" && n.args.agency_type === "State Agency"));
});

test("count_agencies counts the roster on a date, by group, and over time", async () => {
  const total = await countAgencies.run({ until: "2025-12-31" }, data, CTX);
  // Collier, Doral (two rows, one agency), Doña Ana and the pending Limbo County, which was still listed then.
  assert.equal(total.data.agencies, 4);
  assert.deepEqual(total.data.rows, [{ count: 4 }]);
  const early = await countAgencies.run({ until: "2025-03-04", group_by: ["model"] }, data, CTX);
  assert.deepEqual(early.data.rows, [{ model: "Task Force Model", count: 3 }, { model: "Jail Enforcement Model", count: 1 }]);
  assert.equal(early.data.agencies, 3);
  assert.ok(early.notes?.some((n) => /counted under each/.test(n)));
  // Old Town left on 2025-10-20: on the roster in Q3, gone by the end of Q4.
  const series = await countAgencies.run({ group_by: ["period"], period: "quarter", since: "2025-01-01", until: "2025-12-31", state: "FL" }, data, CTX);
  assert.deepEqual(series.data.rows, [
    { period: "2025-Q1", on: "2025-03-31", count: 3 },
    { period: "2025-Q2", on: "2025-06-30", count: 4 },
    { period: "2025-Q3", on: "2025-09-30", count: 4 },
    { period: "2025-Q4", on: "2025-12-31", count: 3 },
  ]);
  assert.equal(series.data.agencies, undefined);
  assert.equal(series.data.agencies_by_period, undefined);
  // Split by model, a period's rows can add up to more than its agencies; agencies_by_period gives the distinct count (#447).
  const byModel = await countAgencies.run({ group_by: ["period", "model"], period: "quarter", since: "2025-01-01", until: "2025-12-31", state: "FL" }, data, CTX);
  assert.deepEqual(byModel.data.agencies_by_period?.map((p) => [p.period, p.agencies]), [["2025-Q1", 3], ["2025-Q2", 4], ["2025-Q3", 4], ["2025-Q4", 3]]);
  assert.ok(byModel.notes?.some((n) => /agencies_by_period gives the distinct agencies in each period/.test(n)));
});

test("count_agencies counts additions and departures in a range, by roster date or signing date", async () => {
  const added = await countAgencies.run({ measure: "added", group_by: ["state"], since: "2021-01-01" }, data, CTX);
  // Collier was already on the roster the day the archive begins, so it is not an addition.
  assert.deepEqual(added.data.rows, [{ state: "FL", count: 3 }, { state: "NM", count: 1 }]);
  assert.ok(added.notes?.some((n) => /The roster archive begins 2021-01-13/.test(n)));
  assert.ok(added.next?.some((n) => n.tool === "list_roster_changes" && n.args.kind === "added"));
  const signed = await countAgencies.run({ measure: "added", date_basis: "signed", since: "2020-01-01", until: "2020-12-31" }, data, CTX);
  assert.equal(signed.data.agencies, 1);
  assert.ok(signed.notes?.some((n) => /earliest signing date ICE's archived rosters list.*agreements signed, not agencies joining/.test(n)));
  const gone = await countAgencies.run({ measure: "removed", since: "2025-10-01", until: "2025-10-31", group_by: ["period"] }, data, CTX);
  assert.deepEqual(gone.data.rows, [{ period: "2025-10", count: 1 }]);
  const dflt = await countAgencies.run({ measure: "added" }, data, CTX);
  assert.ok(dflt.notes?.some((n) => /No since given, so the range starts 2026-10-11, 30 days before 2026-11-10/.test(n)));
  const late = await countAgencies.run({ until: "2030-01-01" }, data, CTX);
  assert.equal(late.data.until, "2026-11-10");
  assert.throws(() => countAgencies.run({ group_by: ["county" as never] }, data, CTX), ToolError);
  assert.throws(() => countAgencies.run({ until: "2020-06-01" }, data, CTX), /archive begins 2021-01-13/);
});

test("count_agencies labels a row whose model column is not a model", async () => {
  const odd = agency({ slug: "odd-township-police-department-fl", name: "Odd Township Police Department", state: "FL", models: ["Municipality"], history: [{ date: "2026-02-01", added: ["Municipality"], removed: [] }] });
  const r = await countAgencies.run({ group_by: ["model"], state: "FL" }, withAgencies([odd]), CTX);
  assert.ok(r.data.rows.some((x) => x.model === "Model not stated by ICE" && x.count === 1));
});

test("lang es sends every page link to the Spanish pages and carries into the follow-ups", async () => {
  const { finishEnvelope } = await import("./server.ts");
  for (const t of TOOLS) assert.deepEqual((t.inputSchema.properties as Record<string, { enum?: string[] }>).lang.enum, ["en", "es"], `${t.name} takes lang`);
  const args = { slug: "collier-county-sheriffs-office-fl", lang: "es" };
  const env = finishEnvelope("get_agency", args, await getAgency.run(args as never, data, CTX), data, CTX);
  const wire = JSON.stringify({ data: env.data, sources: env.sources, next: env.next, entries: env.entries });
  assert.ok(wire.includes(`${CTX.origin}/es/agency/collier-county-sheriffs-office-fl`));
  assert.equal(wire.includes(`${CTX.origin}/en/`), false);
  assert.ok(env.entries?.every((e) => !e.page || e.page.includes("/es/")));
  assert.ok(env.next?.length && env.next.every((n) => n.args.lang === "es"));
  const en = finishEnvelope("get_agency", { slug: args.slug }, await getAgency.run({ slug: args.slug }, data, CTX), data, CTX);
  assert.equal(JSON.stringify(en).includes("/es/"), false);
});

test("a filtered change list says its summary covers every kind", async () => {
  const r = await listRosterChanges.run({ since: "2025-01-01", kind: "removed" }, data, CTX);
  assert.ok(r.notes?.some((n) => /summary counts every kind of change in the range; changes holds only kind removed/.test(n)));
  assert.match(r.notes?.[0] ?? "", /^1 removed changes? between/);
});

test("a missed slug is compared with its own state's agencies first", () => {
  const pool = [
    { slug: "cannon-county-sheriffs-office-tn", name: "Cannon County Sheriff's Office", state: "TN" },
    { slug: "ada-county-sheriffs-office-id", name: "Ada County Sheriff's Office", state: "ID" },
  ];
  assert.deepEqual(nearestSlugs("canyon-county-sheriffs-office-id", pool, 1), ["ada-county-sheriffs-office-id"]);
  assert.deepEqual(nearestSlugs("canyon-county-sheriffs-office-zz", pool, 1), ["cannon-county-sheriffs-office-tn"]);
});

test("the CSV export says pending agencies are not in it", async () => {
  const r = await exportDataset.run({ dataset: "agencies_csv" }, data, CTX);
  assert.ok(r.notes?.some((n) => /The 1 pending agency .* is not in it; search_agencies with status pending/.test(n)));
});

test("the state summary carries 287(g) Watch's reading of state law when the build ships one", async () => {
  const d: McpData = { ...data, legislation: new Map([["FL", { stance: "pro", description: "Requires sheriffs to enter agreements." }]]) };
  const r = await getStateSummary.run({ abbr: "FL" }, d, CTX);
  assert.deepEqual(r.data.state_law, { stance: "State law backs 287(g)", description: "Requires sheriffs to enter agreements." });
  assert.ok(r.notes?.some((n) => /state_law is 287\(g\) Watch's own reading/.test(n)));
  assert.equal((await getStateSummary.run({ abbr: "FL" }, data, CTX)).data.state_law, undefined);
});

test("ICE records are ranked by state in one call, with the release dates and what a count means", async () => {
  const r = await countIceRecords.run({ record: "detainers", group_by: ["state"] }, data, CTX);
  assert.deepEqual(r.data.rows, [{ state: "FL", count: 120 }, { state: "TX", count: 30 }]);
  assert.equal(r.data.records, 150);
  assert.deepEqual(r.data.release, { first_date: "2025-10-01", last_date: "2026-03-06" });
  assert.deepEqual(r.as_of, { detainers: "2026-03-06" });
  assert.ok(r.notes?.some((n) => /counted in the state of the jail it was sent to, whoever made the arrest/.test(n)));
  assert.ok(r.notes?.some((n) => /1 record names no state/.test(n)));
  assert.ok(r.notes?.some((n) => /No agency, jail or county is named/.test(n)));
  assert.equal(r.next?.[0].tool, "count_ice_records");
  const arrests = await countIceRecords.run({ record: "arrests", state: "FL" }, data, CTX);
  assert.deepEqual(arrests.data.rows, [{ count: 60 }]);
  assert.ok(arrests.notes?.some((n) => /The count is a floor/.test(n)));
});

test("a monthly series of ICE records leaves the part-month out and shows a month with none as zero", async () => {
  const r = await countIceRecords.run({ record: "detainers", state: "FL", group_by: ["period"] }, data, CTX);
  assert.deepEqual(r.data.rows, [
    { period: "2025-10", count: 10 },
    { period: "2025-11", count: 0 },
    { period: "2025-12", count: 40 },
    { period: "2026-01", count: 30 },
    { period: "2026-02", count: 35 },
  ]);
  assert.equal(r.data.records, 120);
  assert.ok(r.notes?.some((n) => /2026-03 is covered only in part by the release and left out of the rows \(5 records\)/.test(n)));
  // until is the range the records count covers; left_out says which months the rows stop short of (#447).
  assert.equal(r.data.until, "2026-03");
  assert.deepEqual(r.data.left_out, { months: ["2026-03"], records: 5 });
  const years = await countIceRecords.run({ record: "detainers", state: "FL", group_by: ["period"], period: "year" }, data, CTX);
  assert.deepEqual(years.data.rows, [{ period: "2025", partial: true, count: 50 }, { period: "2026", partial: true, count: 70 }]);
  const ranged = await countIceRecords.run({ record: "detainers", group_by: ["state"], since: "2026-01-15", until: "2030-01" }, data, CTX);
  assert.deepEqual(ranged.data.rows, [{ state: "FL", count: 70 }]);
  assert.equal(ranged.data.until, "2026-03");
  assert.ok(ranged.notes?.some((n) => /the count is cut to those dates/.test(n)));
});

test("ICE records group by outcome or criminality by year only, each on its own table", async () => {
  const r = await countIceRecords.run({ record: "detainers", state: "FL", group_by: ["period", "outcome"] }, data, CTX);
  assert.deepEqual(r.data.rows.filter((x) => x.period === "2026"), [
    { period: "2026", partial: true, outcome: "Booked into ICE detention", count: 55 },
    { period: "2026", partial: true, outcome: "Outcome not yet recorded", count: 8 },
    { period: "2026", partial: true, outcome: "Released without transfer to ICE", count: 5 },
    { period: "2026", partial: true, outcome: "Lifted for another reason", count: 2 },
  ]);
  const crim = await countIceRecords.run({ record: "arrests", group_by: ["criminality"] }, data, CTX);
  assert.deepEqual(crim.data.rows[0], { criminality: "Pending criminal charges", count: 30 });
  await assert.rejects(async () => countIceRecords.run({ record: "detainers", group_by: ["period", "outcome"], period: "month" }, data, CTX), /recorded by year, not by month/);
  await assert.rejects(async () => countIceRecords.run({ record: "detainers", group_by: ["criminality"] }, data, CTX), /criminality belongs to arrests/);
  await assert.rejects(async () => countIceRecords.run({ record: "arrests", since: "2020-01", until: "2020-06" }, data, CTX), /nothing is recorded for 2020-01 to 2020-06/);
  await assert.rejects(async () => countIceRecords.run({ record: "detainers" }, { ...data, iceRecords: undefined }, CTX), /not part of this build/);
});

test("the state summary gives the state's ICE record totals and points at the monthly counts", async () => {
  const r = await getStateSummary.run({ abbr: "FL" }, data, CTX);
  assert.deepEqual(r.data.ice_records, {
    detainers: { total: 120, first_date: "2025-10-01", last_date: "2026-03-06", latest_full_month: { month: "2026-02", count: 35 } },
    arrests: { total: 60, first_date: "2025-10-01", last_date: "2026-03-06", latest_full_month: { month: "2026-02", count: 40 } },
  });
  assert.equal(r.as_of.detainers, "2026-03-06");
  assert.ok(r.next?.some((n) => n.tool === "count_ice_records" && n.args.record === "arrests"));
  assert.ok(r.notes?.some((n) => /ice_records counts ICE's own records tagged 287\(g\) in Florida/.test(n)));
  const nm = await getStateSummary.run({ abbr: "NM" }, data, CTX);
  assert.equal(nm.data.ice_records?.detainers?.total, 0);
  assert.equal((await getStateSummary.run({ abbr: "FL" }, { ...data, iceRecords: undefined }, CTX)).data.ice_records, undefined);
});

test("an agreement's outline comes first, with its PDF, pages and the sections people ask about", async () => {
  const slug = "collier-county-sheriffs-office-fl";
  const r = await getAgreementText.run({ slug }, data, CTX);
  assert.equal(r.data.agreements.length, 1);
  const g = r.data.agreements[0];
  assert.deepEqual({ model: g.model, text: g.text, pages: g.pages, template_revised: g.template_revised }, { model: "Jail Enforcement Model", text: "read", pages: 12, template_revised: "06/04/2025" });
  assert.ok(g.pdf_url.endsWith("collier-jem.pdf"));
  assert.deepEqual(g.sections?.map((x) => x.id), ["preamble", "I", "V", "X", "XVIII", "appendix-b"]);
  assert.equal(r.data.passages, undefined);
  assert.deepEqual(r.next?.map((n) => n.args.section), ["V", "XVIII", "X", "appendix-b", undefined]);
  // Nothing is masked: the contact the agreement names is in its text and on the agency record.
  const whole = await getAgreementText.run({ slug, section: "appendix-b" }, data, CTX);
  assert.ok(whole.data.passages?.some((p) => p.text.includes("jane@example.gov")));
  assert.equal((await getAgency.run({ slug }, data, CTX)).data.moa_poc_email, "jane@example.gov");
  assert.ok(r.sources.some((x) => x.url === g.pdf_url));
  assert.ok(r.notes?.some((n) => /machine reading of ICE's scanned PDF/.test(n)));
  assert.ok(r.notes?.some((n) => /ICE's standard template/.test(n)));
  assert.deepEqual(r.datasets, { agreement_text: { file: "moa_text/collier.json", as_of: "2026-11-10", sha256: "c0ffee" } });
  const agency = await getAgency.run({ slug }, data, CTX);
  assert.equal(agency.next?.[0].tool, "get_agreement_text");
});

test("an agreement is read by section id, by a word in a heading, or by search", async () => {
  const slug = "collier-county-sheriffs-office-fl";
  const byId = await getAgreementText.run({ slug, section: "v" }, data, CTX);
  assert.deepEqual(byId.data.passages?.map((p) => [p.section, p.page]), [["V", 2], ["V", 2]]);
  assert.deepEqual(byId.data.headings, { V: "V. DESIGNATION OF AUTHORIZED FUNCTIONS" });
  const byWord = await getAgreementText.run({ slug, section: "termination" }, data, CTX);
  assert.deepEqual(byWord.data.passages?.map((p) => p.section), ["XVIII"]);
  const found = await getAgreementText.run({ slug, search: "training salaries" }, data, CTX);
  assert.deepEqual(found.data.passages, [
    { section: "X", page: 4, matched: 1, text: "The LEA is responsible for personnel expenses, including salaries and benefits." },
    { section: "X", page: 5, matched: 1, text: "ICE will provide the training at no cost to the LEA." },
  ]);
  assert.match(found.notes?.[0] ?? "", /2 paragraphs have at least one of: training, salaries; 0 have all of them/);
  const both = await getAgreementText.run({ slug, search: "training cost" }, data, CTX);
  assert.deepEqual(both.data.passages?.[0], { section: "X", page: 5, matched: 2, text: "ICE will provide the training at no cost to the LEA." });
  const none = await getAgreementText.run({ slug, search: "helicopter" }, data, CTX);
  assert.deepEqual(none.data.passages, []);
  assert.match(none.notes?.[0] ?? "", /a miss is not proof the agreement is silent/);
  const paged = await getAgreementText.run({ slug, section: "all", limit: 3 }, data, CTX);
  assert.equal(paged.data.passages?.length, 3);
  assert.equal(paged.total, 10);
  assert.ok(paged.next_cursor);
  await assert.rejects(async () => getAgreementText.run({ slug, section: "XXX" }, data, CTX), /No section "XXX".*Its sections: preamble \(Opening\); I \(I\. PURPOSE\)/);
  const wrongModel = await getAgreementText.run({ slug, model: "TFM", section: "V" }, data, CTX);
  assert.match(wrongModel.notes?.[0] ?? "", /has no Task Force Model agreement on file; it holds Jail Enforcement Model/);
});

test("an agreement with no readable text, or none on file, says so and links the PDF", async () => {
  const scan = await getAgreementText.run({ slug: "florida-department-of-corrections-fl" }, withStateAgency(data), CTX);
  assert.equal(scan.data.agreements[0].text, "none");
  assert.equal(scan.data.agreements[0].sections, undefined);
  assert.ok(scan.notes?.some((n) => /scan with no usable text layer/.test(n)));
  assert.ok(scan.sources.some((x) => x.url.endsWith("fdc-wso.pdf")));
  const noBuild = await getAgreementText.run({ slug: "collier-county-sheriffs-office-fl" }, { ...data, agreementText: undefined }, CTX);
  assert.ok(noBuild.notes?.some((n) => /not part of this build/.test(n)));
  const bare = data.active.find((x) => !x.agreements?.length && !x.moa_url);
  if (bare) assert.ok((await getAgreementText.run({ slug: bare.slug }, data, CTX)).notes?.some((n) => /No agreement document is on file/.test(n)));
});

const POOL = [
  { Title: "Sheriff signs task force agreement", Link: "https://www.example-news.com/story", Publication: "example-news.com", Date: "2026-09-10T00:00:00", Lang: "en" },
  { Title: "El alguacil de Collier firma un acuerdo con ICE", Link: "https://www.univision.com/collier", Publication: "univision.com", Date: "2026-09-12T08:00:00", Lang: "es" },
  { Title: "Collier jail holds rise", Link: "https://news.google.com/rss/articles/abc", Publication: "news.google.com", Date: "2026-08-01T00:00:00", Lang: "en" },
  { Title: "Otro idioma", Link: "https://example.fr/x", Publication: "example.fr", Date: "2026-07-01T00:00:00", Lang: "other" },
];
const withPool = (): McpData => ({
  ...data,
  news: async (abbr) => (abbr === "FL" ? { brief: { ...NEWS_FL, en: { ...NEWS_FL.en, summary_html: '<p><a href="https://www.example-news.com/story">one report</a></p>' }, internal: { relevant_articles: POOL } }, file: "news/FL.json", sha256: "feed" } : null),
});

test("a state's press coverage comes newest first in both languages, with the day it was gathered", async () => {
  const r = await listNews.run({ state: "fl" }, withPool(), CTX);
  assert.deepEqual(r.data.articles.map((a) => [a.date, a.language, a.publisher]), [
    ["2026-09-12", "es", "univision.com"],
    ["2026-09-10", "en", "example-news.com"],
    ["2026-08-01", "en", undefined],
    ["2026-07-01", undefined, "example.fr"],
  ]);
  assert.equal(r.data.articles[1].cited_in_brief, true);
  assert.equal(r.data.articles[0].cited_in_brief, undefined);
  assert.deepEqual(r.data.by_language, { en: 2, es: 1, other: 1 });
  assert.deepEqual([r.data.gathered, r.data.oldest, r.data.newest], ["2026-09-15", "2026-07-01", "2026-09-12"]);
  assert.deepEqual(r.as_of, { news: "2026-09-15", roster: data.provenance.roster.snapshot_date });
  assert.deepEqual(r.datasets, { news: { file: "news/FL.json", as_of: "2026-09-15", sha256: "feed" } });
  assert.ok(r.notes?.some((n) => /1 of the 4 are in Spanish/.test(n)));
  assert.ok(r.notes?.some((n) => /gathered \d+ days before the roster snapshot.*search for it in Spanish as well as English/.test(n)));
  assert.ok(r.notes?.some((n) => /other publishers' articles/.test(n)));
});

test("press coverage filters by language, dates and words in the title", async () => {
  const d = withPool();
  const es = await listNews.run({ state: "FL", language: "es" }, d, CTX);
  assert.deepEqual(es.data.articles.map((a) => a.url), ["https://www.univision.com/collier"]);
  assert.deepEqual(es.next?.[0], { tool: "list_news", args: { state: "FL", language: "en" }, why: "2 articles in English were gathered for Florida too" });
  const q = await listNews.run({ state: "FL", q: "Collier alguacil" }, d, CTX);
  assert.deepEqual(q.data.articles.map((a) => a.date), ["2026-09-12"]);
  assert.equal(q.total, 1);
  const ranged = await listNews.run({ state: "FL", since: "2026-09-01", until: "2026-09-11" }, d, CTX);
  assert.deepEqual(ranged.data.articles.map((a) => a.date), ["2026-09-10"]);
  const none = await listNews.run({ state: "FL", q: "helicopter" }, d, CTX);
  assert.deepEqual(none.data.articles, []);
  assert.ok(none.notes?.some((n) => /q matches whole words in titles only/.test(n)));
  const empty = await listNews.run({ state: "NM" }, d, CTX);
  assert.ok(empty.notes?.some((n) => /No press coverage is on file for New Mexico/.test(n)));
  await assert.rejects(async () => listNews.run({ state: "ZZ" }, d, CTX), /two-letter state/);
  await assert.rejects(async () => listNews.run({ state: "FL", since: "last week" }, d, CTX), /since must be a date/);
  const summary = await getStateSummary.run({ abbr: "FL" }, d, CTX);
  assert.ok(summary.next?.some((n) => n.tool === "list_news" && /every press article gathered for Florida.*built 2026-09-15, drew on 4 \(1 in Spanish\)/.test(n.why)));
});

const FRESH_POOL = {
  abbr: "FL",
  state: "Florida",
  gathered: "2026-11-15",
  window: { start: "2026-08-17", end: "2026-11-15", mode: "rolling90", expanded: false },
  counts: { matching: 900, matching_287g: 140, matching_collab: 410, pool: 4, pool_287g: 1, pool_collab: 2, en: 3, es: 1, other: 0 },
  newest: "2026-11-14",
  fingerprint: "f00d",
  articles: [
    { title: "County jail signs 287(g) agreement", url: "https://www.example-news.com/story", publication: "example-news.com", date: "2026-11-14", fetched: "2026-11-15", lang: "en", is_287g: true, is_collab: true },
    { title: "City council votes to limit police cooperation with ICE", url: "https://www.example-news.com/ordinance", publication: "example-news.com", date: "2026-11-12", fetched: "2026-11-13", lang: "en", is_287g: false, is_collab: true },
    { title: "Redadas en Miami", url: "https://www.univision.com/redadas", publication: "univision.com", date: "2026-11-10", fetched: "2026-11-11", lang: "es", is_287g: false, is_collab: false },
    // No is_collab: a pool file from before #405. Its topics decide.
    { title: "Detention center expands", url: "https://example.org/detention", publication: null, date: null, fetched: "2026-11-01", lang: "en", is_287g: false, topics: ["detention"] },
  ],
};
const withFreshPool = (): McpData => ({ ...withPool(), newsPool: async (abbr) => (abbr === "FL" ? { pool: FRESH_POOL, file: "news_pool/FL.json", sha256: "beef" } : null) });

test("articles kept from earlier pulls are marked archived, and the newer of two articles is the current state (#429)", async () => {
  const old = { title: "Doral council to vote on ending its agreement", url: "https://www.example-news.com/doral-july", publication: "example-news.com", date: "2026-07-01", fetched: "2026-07-02", lang: "en", is_287g: true, is_collab: true, archived: true as const };
  const d = { ...withFreshPool(), newsPool: async (abbr: string) => (abbr === "FL" ? { pool: { ...FRESH_POOL, articles: [...FRESH_POOL.articles, old] }, file: "news_pool/FL.json", sha256: "beef" } : null) };
  const r = await listNews.run({ state: "FL" }, d, CTX);
  assert.equal(r.data.articles.find((a) => a.url === old.url)?.archived, true);
  assert.equal(r.data.articles.find((a) => a.url === "https://www.example-news.com/story")?.archived, undefined);
  assert.ok(r.notes?.some((n) => /^1 of the 5 are older than the current window \(2026-08-17 to 2026-11-15\) and carry archived/.test(n)));
  assert.ok(r.notes?.some((n) => /^Where articles disagree, the newer one is the current state/.test(n)));
});

// Shapes from testing against Nevada and Florida (#406).
const LOOSE_POOL = {
  ...FRESH_POOL,
  abbr: "NV",
  state: "Nevada",
  articles: [
    { title: "North Las Vegas police end 287(g) talks", url: "https://a.example/nlv", publication: "reviewjournal.com", date: "2026-11-10", fetched: "2026-11-11", lang: "en", is_287g: true },
    { title: "Las Vegas sheriff weighs ICE request", url: "https://a.example/lv", publication: "reviewjournal.com", date: "2026-11-09", fetched: "2026-11-11", lang: "en", is_287g: false },
    { title: "Arrestan a niños en las escuelas del país", url: "https://a.example/es", publication: "Univision", date: "2026-11-08", fetched: "2026-11-11", lang: "es", is_287g: false },
    { title: "Washoe County jail adds ICE desk", url: "https://a.example/washoe", publication: "rgj.com", date: "2026-11-07", fetched: "2026-11-11", lang: "en", is_287g: false },
    { title: "Vermont attorney general Clark sues over detainers", url: "https://a.example/vt", publication: "vtdigger.org", date: "2026-11-06", fetched: "2026-11-11", lang: "en", is_287g: false },
    { title: "Clark County commission hears 287(g) testimony", url: "https://a.example/clark", publication: "The Independent Florida Alligator", date: "2026-11-05", fetched: "2026-11-11", lang: "en", is_287g: true },
    { title: "Alligator Alcatraz detainees moved", url: "https://a.example/alcatraz", publication: "reviewjournal.com", date: "2026-11-04", fetched: "2026-11-11", lang: "en", is_287g: false },
  ],
};

test("q finds the phrase or every word as whole words in the title, and widens only when nothing has them all", async () => {
  const d: McpData = { ...withPool(), stateNames: { ...data.stateNames, NV: "Nevada" }, newsPool: async (abbr) => (abbr === "NV" ? { pool: LOOSE_POOL, file: "news_pool/NV.json", sha256: "beef" } : null), news: async () => null };
  const urls = async (args: Record<string, unknown>) => (await listNews.run({ state: "NV", ...args }, d, CTX)).data.articles.map((a) => a.url);
  assert.deepEqual(await urls({ q: "Las Vegas" }), ["https://a.example/nlv", "https://a.example/lv"]);
  assert.deepEqual(await urls({ q: "North Las Vegas" }), ["https://a.example/nlv"]);
  assert.deepEqual(await urls({ q: "Clark County" }), ["https://a.example/clark"]);
  assert.deepEqual(await urls({ q: "Nye County" }), []);
  assert.deepEqual(await urls({ q: "Alligator" }), ["https://a.example/alcatraz"]);
  assert.deepEqual(await urls({ outlet: "Florida Alligator" }), ["https://a.example/clark"]);
  const widened = await listNews.run({ state: "NV", q: "Henderson Vegas" }, d, CTX);
  assert.deepEqual(widened.data.articles.map((a) => a.url), ["https://a.example/nlv", "https://a.example/lv"]);
  assert.ok(widened.notes?.some((n) => /No title has every word/.test(n)));
});

test("press coverage comes from the pool pulled on the last refresh when the build has one, and says how much of it is about collaboration and about 287(g)", async () => {
  const d = withFreshPool();
  const r = await listNews.run({ state: "FL" }, d, CTX);
  assert.equal(r.data.gathered, "2026-11-15");
  assert.deepEqual(r.data.articles.map((a) => [a.date, a.about_collaboration, a.about_287g, a.cited_in_brief]), [["2026-11-14", true, true, true], ["2026-11-12", true, false, undefined], ["2026-11-10", false, false, undefined], [undefined, false, false, undefined]]);
  assert.equal(r.data.articles[3].publisher, "example.org");
  assert.equal(r.data.about_collaboration, 2);
  assert.equal(r.data.about_287g, 1);
  assert.deepEqual(r.data.matching, { all: 900, about_collaboration: 410, about_287g: 140, window_start: "2026-08-17", window_end: "2026-11-15" });
  assert.deepEqual(r.as_of, { news_pool: "2026-11-15", roster: data.provenance.roster.snapshot_date });
  assert.deepEqual(r.datasets, { news_pool: { file: "news_pool/FL.json", as_of: "2026-11-15", sha256: "beef" } });
  assert.ok(r.notes?.some((n) => /a selection of the wider coverage: 900 articles .* 410 of them about cooperation and the fights over it, 140 about 287\(g\) itself/.test(n)));
  assert.ok(r.notes?.some((n) => /2 of the 4 are about local or state police working with ICE or DHS.*1 of those are about the 287\(g\) agreements themselves/.test(n)));
  assert.ok(r.next?.some((n) => n.tool === "list_news" && n.args.only_collaboration === true));
  assert.equal(r.notes?.some((n) => /days before the roster snapshot/.test(n)), false);
  assert.equal(r.data.gathered_articles, 4);
  assert.equal(r.data.listed, undefined);
  const only = await listNews.run({ state: "FL", only_287g: true }, d, CTX);
  assert.deepEqual(only.data.articles.map((a) => a.url), ["https://www.example-news.com/story"]);
  // Each count names its base: by_language the filtered list, about_* every article gathered (#450).
  assert.deepEqual(only.data.listed, { only: "287g", articles: 1 });
  assert.equal(only.data.gathered_articles, 4);
  assert.equal(only.data.about_collaboration, 2);
  assert.ok(only.notes?.some((n) => /by_language counts the 1 287\(g\) articles in this list; about_collaboration and about_287g count all 4 gathered/.test(n)));
  // The collaboration filter keeps the agreement story and the ordinance fight, and drops general enforcement news.
  const collab = await listNews.run({ state: "FL", only_collaboration: true }, d, CTX);
  assert.deepEqual(collab.data.articles.map((a) => a.url), ["https://www.example-news.com/story", "https://www.example-news.com/ordinance"]);
  assert.ok(collab.notes?.some((n) => /2 of the 2 collaboration articles/.test(n)));
  // A pool file from before #405 carries no counts.matching_collab; the older sentence is used.
  const { matching_collab: _dropped, ...oldCounts } = FRESH_POOL.counts;
  const older = await listNews.run({ state: "FL" }, { ...d, newsPool: async () => ({ pool: { ...FRESH_POOL, counts: oldCounts }, file: "news_pool/FL.json", sha256: "beef" }) }, CTX);
  assert.ok(older.notes?.some((n) => /900 articles on 287\(g\), enforcement and detention .* 140 of them about 287\(g\)/.test(n)));
  assert.equal(older.data.matching?.about_collaboration, undefined);
  // A state with no pool file falls back to the list its brief was written from.
  const fallback = await listNews.run({ state: "FL", only_287g: true }, { ...withPool(), newsPool: async () => null }, CTX);
  assert.equal(fallback.data.gathered, "2026-09-15");
  assert.equal(fallback.data.articles.length, 4);
  assert.ok(fallback.notes?.some((n) => /only_287g was not applied/.test(n)));
  // The pool alone is enough when the brief cannot be fetched; with neither, the failure is reported.
  const briefDown: McpData = { ...d, news: async () => { throw new DataError("news/FL.json: HTTP 500"); } };
  assert.equal((await listNews.run({ state: "FL" }, briefDown, CTX)).data.articles.length, 4);
  await assert.rejects(async () => listNews.run({ state: "FL" }, { ...briefDown, newsPool: undefined }, CTX), /could not be fetched \(news\/FL.json: HTTP 500\)/);
});

test("get_state_summary sets the state's interstate figures beside the lower 48's, equal to what the state page reads", async () => {
  const ss = stateShares(decode(INTERSTATES_RAW));
  const fl = (await getStateSummary.run({ abbr: "FL" }, data, CTX)).data.interstates!;
  const tx = (await getStateSummary.run({ abbr: "TX" }, data, CTX)).data.interstates!;
  for (const [abbr, ix] of [["FL", fl], ["TX", tx]] as const) {
    assert.equal(ix.task_force.state, Math.round(ss[abbr].tf * 10) / 1000, `${abbr} task_force`);
    assert.equal(ix.local_any.state, Math.round(ss[abbr].local * 10) / 1000, `${abbr} local_any`);
    assert.equal(ix.patrol?.name ?? null, ss[abbr].patrol, `${abbr} patrol`);
  }
  assert.deepEqual(fl, {
    page: "https://staging.287g.recoveredfactory.net/en/interstates?state=FL",
    miles: { state: 249, national: 435 },
    task_force: { state: 0.375, national: 0.357 },
    local_any: { state: 0.375, national: 0.286 },
    patrol: undefined,
    patrol_states: 1,
  });
  assert.deepEqual(tx.patrol, { name: "Texas Highway Patrol (DPS)", page: "https://staging.287g.recoveredfactory.net/en/agency/texas-department-of-public-safety-tx", task_force_since: "2026-02-05" });
  assert.equal(tx.task_force.state, 1);
  assert.equal(tx.local_any.state, 0.5);
  const r = await getStateSummary.run({ abbr: "TX" }, data, CTX);
  assert.equal(r.as_of.interstates, "2026-11-10");
  assert.ok(r.sources.some((s) => s.url === "https://staging.287g.recoveredfactory.net/en/interstates?state=TX"));
  assert.ok(r.notes?.some((n) => /^interstates: 100\.0% of Texas's 62 interstate miles .* counting the Texas Highway Patrol \(DPS\)'s statewide agreement, against 35\.7% in the lower 48 \(2026-11-10\)/.test(n)));
  for (const caveat of [/Matching isn't perfect/, /Census boundaries aren't jurisdictions/, /Census Bureau's 2024 TIGER\/Line primary roads/, /ICE's list as of 2026-11-10/, /7 local agencies/]) assert.ok(r.notes?.some((n) => caveat.test(n)), String(caveat));
  assert.ok(r.next?.some((n) => n.tool === "get_interstate" && n.args.route === "I-10"));
});

test("a state off the interstates map, a build without the file and a failed fetch each answer without interstates", async () => {
  const ak = await getStateSummary.run({ abbr: "AK" }, { ...data, stateNames: { ...data.stateNames, AK: "Alaska" } }, CTX);
  assert.equal(ak.data.interstates, undefined);
  assert.ok(ak.notes?.some((n) => /Alaska has no interstate on 287\(g\) Watch's interstates map, which covers the lower 48/.test(n)));
  const none = await getStateSummary.run({ abbr: "FL" }, { ...data, interstates: undefined }, CTX);
  assert.equal(none.data.interstates, undefined);
  assert.equal(none.as_of.interstates, undefined);
  const down = await getStateSummary.run({ abbr: "FL" }, { ...data, interstates: async () => { throw new DataError("interstates.json: HTTP 502"); } }, CTX);
  assert.equal(down.data.interstates, undefined);
  assert.ok(down.notes?.some((n) => /Interstate coverage could not be fetched \(interstates.json: HTTP 502\)/.test(n)));
  await assert.rejects(async () => getInterstate.run({ route: "I-10" }, { ...data, interstates: undefined }, CTX), /not part of this build/);
});

test("a leg of a route walks it in travel order, every agreement type, both directions (#493)", async () => {
  const east = (await getInterstate.run({ route: "I-10", from: "El Paso", to: "jacksonville, fl" }, data, CTX)).data as RouteAnswer;
  const leg = east.leg!;
  assert.equal(leg.from, "El Paso");
  assert.equal(leg.miles, 230);
  assert.deepEqual(leg.stretches.map((x) => [x.state, x.coverage, x.start_mi, x.end_mi]), [["TX", "task_force", 0, 50], ["FL", "task_force", 50, 112], ["FL", "none", 112, 230]]);
  assert.equal(leg.stretches[0].patrol, "Texas Highway Patrol (DPS)");
  assert.deepEqual(leg.agencies.map((a) => [a.name, a.at_mi, a.task_force]), [["El Paso County Sheriff's Office", 0, false], ["Collier County Sheriff's Office", 50, true]]);
  assert.deepEqual(leg.task_force, { miles: 112, share: 0.486 });
  const west = ((await getInterstate.run({ route: "I-10", from: "Jacksonville", to: "El Paso" }, data, CTX)).data as RouteAnswer).leg!;
  assert.deepEqual(west.stretches.map((x) => x.coverage), ["none", "task_force", "task_force"]);
  assert.deepEqual(west.agencies.map((a) => a.name), ["Collier County Sheriff's Office", "El Paso County Sheriff's Office"]);
  // A state as an end takes in its whole stretch.
  assert.equal(((await getInterstate.run({ route: "I-10", from: "TX", to: "Florida" }, data, CTX)).data as RouteAnswer).leg!.miles, 249);
  const r = await getInterstate.run({ route: "I-10", from: "El Paso", to: "Jacksonville" }, data, CTX);
  assert.match(r.notes?.[0] ?? "", /^I-10 from El Paso to Jacksonville: 230 mi.*travel order.*no agreement at all; that is not the same as no immigration enforcement/);
  assert.equal(r.next?.[0]?.args.slug, "collier-county-sheriffs-office-fl");
  await assert.rejects(async () => getInterstate.run({ route: "I-10", from: "Tallahassee", to: "El Paso" }, data, CTX), /from "Tallahassee" is not on I-10's map\. Use a city the map labels \(El Paso, Jacksonville\) or a state it crosses \(TX, FL\)/);
  await assert.rejects(async () => getInterstate.run({ route: "I-10", from: "El Paso" }, data, CTX), /Give both from and to/);
});

test("get_interstate reads a route however it is written and answers with its states, patrols and agencies", async () => {
  for (const route of ["I-10", "i 10", "Interstate 10", "I10", "10", " ih-10 "]) assert.equal(((await getInterstate.run({ route }, data, CTX)).data as RouteAnswer).route, "I-10", route);
  await assert.rejects(async () => getInterstate.run({ route: "I-99" }, data, CTX), /I-99 is not an interstate on the map/);
  await assert.rejects(async () => getInterstate.run({ route: "the big one" }, data, CTX), ToolError);
  const r = await getInterstate.run({ route: "I-10" }, data, CTX);
  assert.deepEqual(r.data, {
    route: "I-10",
    page: "https://staging.287g.recoveredfactory.net/en/interstates?interstate=I-10",
    miles: 249,
    states: ["TX", "FL"],
    task_force: { share: 0.5, national: 0.357, longest_stretch_mi: 124 },
    local_any: { share: 0.375, national: 0.286, longest_stretch_mi: 62 },
    by_state: [
      { state: "TX", name: "Texas", miles: 62, task_force: 1, local_any: 0.5, patrol: "Texas Highway Patrol (DPS)" },
      { state: "FL", name: "Florida", miles: 186, task_force: 0.333, local_any: 0.333, patrol: undefined },
    ],
    patrols: [{ state: "TX", name: "Texas Highway Patrol (DPS)", page: "https://staging.287g.recoveredfactory.net/en/agency/texas-department-of-public-safety-tx", task_force_since: "2026-02-05", miles: 62 }],
    agencies: [{ name: "Collier County Sheriff's Office", page: "https://staging.287g.recoveredfactory.net/en/agency/collier-county-sheriffs-office-fl", state: "FL", level: "county", task_force_since: "2025-03-05", miles: 62 }],
    agencies_total: 1,
  });
  assert.deepEqual(r.as_of, { interstates: "2026-11-10" });
  assert.equal(r.sources[0].url, "https://staging.287g.recoveredfactory.net/en/interstates?interstate=I-10");
  assert.ok(r.sources.some((s) => s.publisher === "U.S. Census Bureau"));
  assert.ok(r.notes?.some((n) => /^50\.0% of I-10's length runs where state or local officers can make immigration arrests on patrol/.test(n)));
  assert.ok(r.notes?.some((n) => /Census boundaries aren't jurisdictions/.test(n)));
  assert.deepEqual(r.next?.map((n) => [n.tool, n.args]), [["get_agency", { slug: "collier-county-sheriffs-office-fl" }], ["get_state_summary", { abbr: "FL" }]]);
  // Old Town left ICE's list before the as-of date, so I-4 is covered only where Doral is.
  assert.equal(((await getInterstate.run({ route: "I-4" }, data, CTX)).data as RouteAnswer).task_force.share, 0.5);
});

test("get_interstate without a route ranks the routes, nationally or within a state", async () => {
  const all = await getInterstate.run({}, data, CTX);
  const list = all.data as RouteList;
  assert.deepEqual(list.routes.map((r) => [r.route, r.task_force]), [["I-4", 0.5], ["I-10", 0.5], ["I-25", 0]]);
  assert.deepEqual(list.totals, { task_force: 0.357, local_any: 0.286, miles: 435 });
  assert.equal(all.total, 3);
  const byMiles = (await getInterstate.run({ sort: "miles" }, data, CTX)).data as RouteList;
  assert.deepEqual(byMiles.routes.map((r) => r.route), ["I-10", "I-25", "I-4"]);
  const fl = (await getInterstate.run({ state: "fl" }, data, CTX)).data as RouteList;
  assert.deepEqual(fl.routes.map((r) => [r.route, r.miles, r.task_force]), [["I-4", 62, 0.5], ["I-10", 186, 0.333]]);
  assert.deepEqual(fl.totals, { task_force: 0.375, local_any: 0.375, miles: 249 });
  const paged = await getInterstate.run({ limit: 2 }, data, CTX);
  assert.ok(paged.next_cursor);
  assert.deepEqual(((await getInterstate.run({ limit: 2, cursor: paged.next_cursor }, data, CTX)).data as RouteList).routes.map((r) => r.route), ["I-25"]);
  await assert.rejects(async () => getInterstate.run({ state: "AK" }, { ...data, stateNames: { ...data.stateNames, AK: "Alaska" } }, CTX), /No interstate in Alaska is on the map/);
  await assert.rejects(async () => getInterstate.run({ sort: "longest" as never }, data, CTX), /sort must be covered or miles/);
});

test("interstate answers cite the file's version in the ledger and link the Spanish explorer for lang es", async () => {
  const { finishEnvelope } = await import("./server.ts");
  const args = { route: "I-10", lang: "es" };
  const env = finishEnvelope("get_interstate", args, await getInterstate.run(args, data, CTX), data, CTX);
  assert.deepEqual(env.ledger?.datasets.interstates, { file: "interstates.json", as_of: "2026-11-10", sha256: "1a2b3c" });
  assert.equal((env.data as RouteAnswer).page, "https://staging.287g.recoveredfactory.net/es/interstates?interstate=I-10");
  assert.ok(env.entries?.some((e) => e.id === "model_tfm"));
  const st = finishEnvelope("get_state_summary", { abbr: "FL", lang: "es" }, await getStateSummary.run({ abbr: "FL", lang: "es" }, data, CTX), data, CTX);
  assert.equal((st.data as { interstates: { page: string } }).interstates.page, "https://staging.287g.recoveredfactory.net/es/interstates?state=FL");
  assert.equal(st.ledger?.datasets.interstates?.sha256, "1a2b3c");
});

test("get_agency returns the agency's directory contact details, credited as 287(g) Watch's match (#462)", async () => {
  const r = await getAgency.run({ slug: "collier-county-sheriffs-office-fl" }, data, CTX);
  const d = r.data as Record<string, unknown>;
  assert.equal(d.contact_phone, "(239) 252-0555");
  assert.match(String(d.contact_address), /Tamiami/);
  const src = (d.field_sources as { fields: string[]; source: string }[]).find((x) => x.fields.includes("contact_phone"));
  assert.match(src!.source, /match of the agency to public directories/);
});

test("news_brief.cited follows the composer's ranking, original local reporting first, when the brief carries one (#448)", async () => {
  const html = '<p><a href="https://aggregator.example/copy">copy</a> and <a href="https://localpaper.example/original">original</a></p>';
  const relevant = [
    { Title: "Copy", Link: "https://aggregator.example/copy", Publication: "aggregator.example", Date: "2026-09-14", Lang: "en" },
    { Title: "Original", Link: "https://localpaper.example/original", Publication: "localpaper.example", Date: "2026-09-10", Lang: "en" },
  ];
  const brief = (cited_sources?: { rank: number; url: string }[]) => ({ ...NEWS_FL, en: { ...NEWS_FL.en, summary_html: html }, internal: { relevant_articles: relevant, ...(cited_sources ? { cited_sources } : {}) } });
  const run = async (b: ReturnType<typeof brief>) => (await getStateSummary.run({ abbr: "FL" }, { ...fixtureData(), news: async () => ({ brief: b, file: "news/FL.json", sha256: "feed" }) }, CTX)).data.news_brief?.cited?.map((c) => c.url);
  assert.deepEqual(await run(brief([{ rank: 1, url: "https://localpaper.example/original" }, { rank: 2, url: "https://aggregator.example/copy" }])), ["https://localpaper.example/original", "https://aggregator.example/copy"]);
  // Without a ranking, newest first, as before.
  assert.deepEqual(await run(brief()), ["https://aggregator.example/copy", "https://localpaper.example/original"]);
});

test("the instructions keep 287(g) Watch's data apart from outside material and ask for inline links, near the top (#474)", async () => {
  const { instructions } = await import("./server.ts");
  const paras = instructions(CTX.origin).split("\n\n");
  assert.match(paras[1], /^Keep our data apart from everything else\..*your own background knowledge is not.*Link liberally and inline.*Never cite by outlet and year alone/);
});
