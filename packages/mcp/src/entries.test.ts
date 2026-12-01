import assert from "node:assert/strict";
import { test } from "node:test";
import { ENTRIES, entriesFor, getEntry } from "./entries.ts";
import { ToolError } from "./envelope.ts";
import { CTX, fixtureData } from "./fixtures/data.ts";
import { getAgency } from "./tools/get_agency.ts";
import { getStateSummary } from "./tools/get_state_summary.ts";
import { listRosterChanges } from "./tools/list_roster_changes.ts";
import { searchAgencies } from "./tools/search_agencies.ts";
import { exportDataset } from "./tools/export_dataset.ts";

const ids = (refs: { id: string }[]) => refs.map((r) => r.id);

test("entries follow the data: models present, statuses present, and the tool", async () => {
  const data = fixtureData();
  const collier = await getAgency.run({ slug: "collier-county-sheriffs-office-fl" }, data, CTX);
  assert.deepEqual(ids(entriesFor("get_agency", collier.data, CTX.origin)), ["model_tfm", "model_jem", "roster_entry", "reporting_context", "outside_sources"]);
  const summary = await getStateSummary.run({ abbr: "FL" }, data, CTX);
  assert.ok(ids(entriesFor("get_state_summary", summary.data, CTX.origin)).includes("reporting_context"));
  const terminated = await searchAgencies.run({ status: "terminated" }, data, CTX);
  assert.ok(ids(entriesFor("search_agencies", terminated.data, CTX.origin)).includes("terminated_vs_pending"));
  const active = await searchAgencies.run({ state: "FL" }, data, CTX);
  assert.ok(!ids(entriesFor("search_agencies", active.data, CTX.origin)).includes("terminated_vs_pending"));
  const changes = await listRosterChanges.run({ since: "2020-01-01" }, data, CTX);
  assert.ok(ids(entriesFor("list_roster_changes", changes.data, CTX.origin)).includes("terminated_vs_pending"));
  assert.deepEqual(entriesFor("export_dataset", (await exportDataset.run({}, data, CTX)).data, CTX.origin), []);
});

test("get_entry returns an entry with sources; an unknown id is a tool error that lists the ids", () => {
  const data = fixtureData();
  const r = getEntry.run({ id: "roster_entry" }, data, CTX) as { data: { id: string }; sources: unknown[]; as_of: Record<string, string> };
  assert.equal(r.data.id, "roster_entry");
  assert.ok(r.sources.length > 0);
  assert.ok(r.as_of.entries);
  assert.throws(() => getEntry.run({ id: "nope" }, data, CTX), (e: unknown) => e instanceof ToolError && /model_tfm/.test((e as Error).message));
  for (const e of ENTRIES) assert.ok(e.text.length > 100 && e.sources.every((s) => s.url.startsWith("https://")), e.id);
});

test("an entry reference carries a gloss and a page, so a model name can be explained and linked without a second call", async () => {
  const data = fixtureData();
  const collier = await getAgency.run({ slug: "collier-county-sheriffs-office-fl" }, data, CTX);
  const refs = entriesFor("get_agency", collier.data, CTX.origin);
  const jem = refs.find((r) => r.id === "model_jem")!;
  assert.match(jem.gloss, /jails only/);
  assert.equal(jem.page, `${CTX.origin}/en/model/jail`);
  for (const e of ENTRIES) assert.ok(e.gloss.length > 30 && e.gloss.length < 220, e.id);
});

test("a model entry counts the active agencies under it and cites its page first; about carries the site and contact", () => {
  const data = fixtureData();
  const wso = getEntry.run({ id: "model_wso" }, data, CTX) as { data: Record<string, unknown>; sources: { url: string }[]; as_of: Record<string, string> };
  assert.equal(wso.data.active_agencies, 2);
  assert.equal(wso.as_of.roster, data.provenance.roster.snapshot_date);
  assert.equal(wso.sources[0].url, `${CTX.origin}/en/model/wso`);
  const about = getEntry.run({ id: "about" }, data, CTX) as { data: Record<string, unknown> };
  assert.equal(about.data.site, CTX.origin);
  assert.equal(about.data.contact, data.provenance.site.contact);
});

test("the WSO entry gives the 48-hour hold and one-day training as ICE's 2019 terms, with the release as a source", async () => {
  const { fixtureData, CTX } = await import("./fixtures/data.ts");
  const r = await getEntry.run({ id: "model_wso" }, fixtureData(), CTX);
  const d = r.data as { text: string };
  assert.match(d.text, /ICE has 48 hours to take custody/);
  assert.match(d.text, /one day from ICE staff/);
  assert.match(d.text, /archived and not reflective of current practice/);
  assert.ok(r.sources.some((s) => /ice-launches-program-strengthen-immigration-enforcement/.test(s.url)));
});

test("an entry's own sources link the site being served, as its page does", async () => {
  const r = await getEntry.run({ id: "reporting_context" }, fixtureData(), CTX);
  assert.ok(r.sources?.length);
  for (const s of r.sources ?? []) assert.ok(s.url.startsWith(`${CTX.origin}/`), s.url);
  const prod = await getEntry.run({ id: "reporting_context" }, fixtureData(), { ...CTX, origin: "https://287g.recoveredfactory.net" });
  assert.ok(prod.sources?.every((s) => s.url.startsWith("https://287g.recoveredfactory.net/")));
});

test("the outside_sources gloss carries the labeling and linking rule, and get_entry envelope explains every part of a result (#476)", async () => {
  const data = fixtureData();
  const collier = await getAgency.run({ slug: "collier-county-sheriffs-office-fl" }, data, CTX);
  const outside = entriesFor("get_agency", collier.data, CTX.origin).find((r) => r.id === "outside_sources")!;
  assert.match(outside.gloss, /not from 287\(g\) Watch.*your own knowledge.*labeled.*linked/);
  const env = getEntry.run({ id: "envelope" }, data, CTX) as unknown as { data: { text: string } };
  for (const part of ["as_of", "sources", "license", "notes", "next", "next_cursor", "entries", "ledger", "about"]) assert.match(env.data.text, new RegExp(`\\b${part}\\b`), part);
});
