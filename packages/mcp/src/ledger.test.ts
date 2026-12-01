import assert from "node:assert/strict";
import { test } from "node:test";
import { PROVENANCE } from "./fixtures/data.ts";
import { ledgerEntry } from "./ledger.ts";

test("a ledger entry names the datasets behind as_of, the build, and a hash of the data", () => {
  const prov = { ...PROVENANCE, datasets: { ...PROVENANCE.datasets, roster: { file: "agency_index.json", sha256: "r", bytes: 1, records: 1, as_of: "2026-11-10", sources: [], license: PROVENANCE.datasets.agencies_csv.license }, terminated: { file: "terminated_agencies.json", sha256: "t", bytes: 1, records: 1, as_of: "2026-11-10", sources: [], license: PROVENANCE.datasets.agencies_csv.license } } };
  const a = ledgerEntry("get_agency", { slug: "x", detail: undefined }, { data: { slug: "x" }, as_of: { roster: "2026-11-10", fbi_lee: "2025" } }, prov);
  assert.deepEqual(Object.keys(a.datasets).sort(), ["roster", "terminated"]);
  assert.equal(a.datasets.roster.sha256, "r");
  assert.deepEqual(a.args, { slug: "x" });
  assert.equal(a.commit, PROVENANCE.commit);
  assert.match(a.data_sha256, /^[0-9a-f]{64}$/);
  const b = ledgerEntry("get_agency", { slug: "x" }, { data: { slug: "x" }, as_of: { roster: "2026-11-10" } }, prov);
  assert.equal(a.data_sha256, b.data_sha256, "same data, same hash");
  assert.notEqual(a.data_sha256, ledgerEntry("get_agency", {}, { data: { slug: "y" }, as_of: {} }, prov).data_sha256);
});
