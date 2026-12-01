import assert from "node:assert/strict";
import { test } from "node:test";
import { daysBefore, rosterChanges, summarize } from "./diff.ts";
import { ACTIVE, PENDING, TERMINATED } from "./fixtures/data.ts";
import type { AgencyRecord } from "./types.ts";

const ALL = [...ACTIVE, ...TERMINATED, ...PENDING];

test("one real agency in two roster rows yields one event, not two", () => {
  const changes = rosterChanges(ALL, "2025-10-01", "2025-10-01");
  const doral = changes.filter((c) => c.name === "Doral Police Department");
  assert.equal(doral.length, 1);
  assert.equal(doral[0].kind, "model_change");
  assert.deepEqual(doral[0].added, ["Warrant Service Officer"]);
});

test("added, removed and model_change are classified and the window is inclusive", () => {
  const changes = rosterChanges(ALL, "2025-03-04", "2025-10-20");
  const kinds = Object.fromEntries(changes.map((c) => [`${c.slug}@${c.date}`, c.kind]));
  assert.equal(kinds["collier-county-sheriffs-office-fl@2025-03-04"], "model_change");
  assert.equal(kinds["doral-police-department-fl@2025-03-04"], "added");
  assert.equal(kinds["old-town-police-department-fl@2025-10-20"], "removed");
  assert.equal(kinds["limbo-county-sheriffs-office-fl@2025-06-01"], "added");
  assert.equal(kinds["dona-ana-county-sheriffs-office-nm@2025-11-01"], undefined);
  assert.deepEqual(summarize(changes), { added: 3, removed: 1, model_changes: 2 });
});

const agency = (slug: string, status: AgencyRecord["status"], history: AgencyRecord["history"], over: Partial<AgencyRecord> = {}): AgencyRecord =>
  ({ ...TERMINATED[0], slug, name: slug, status, terminated_date: null, first_seen_date: history?.[0]?.date ?? null, history, ...over }) as AgencyRecord;
const TF = "Task Force Model";
const WSO = "Warrant Service Officer";
const kinds = (a: AgencyRecord) => rosterChanges([a], "2000-01-01", "2030-01-01").map((c) => `${c.date} ${c.kind} +${c.added?.join("|") ?? ""} -${c.removed?.join("|") ?? ""}`).reverse();

test("a departure is one removal, never also a model change (#442)", () => {
  // Lewisville PD (IN): the drop to no models is the removal, on its terminated_date.
  const lewisville = agency("lewisville-police-department-in", "terminated", [{ date: "2025-09-01", added: [TF], removed: [] }, { date: "2026-03-14", added: [], removed: [TF] }], { terminated_date: "2026-03-14" });
  assert.deepEqual(kinds(lewisville), ["2025-09-01 added +Task Force Model -", "2026-03-14 removed + -Task Force Model"]);
});

test("a pending agency's drop is not reported until it is a departure (#442)", () => {
  // Holland PD (IN), missing from the 2026-11-19 snapshot only.
  const holland = agency("holland-police-department-in", "pending", [{ date: "2026-04-21", added: [TF], removed: [] }, { date: "2026-11-19", added: [], removed: [TF] }]);
  assert.deepEqual(kinds(holland), ["2026-04-21 added +Task Force Model -"]);
});

test("an absence the agency came back from is a removal and an addition", () => {
  const union = agency("union-county-sheriffs-office-nc", "active", [
    { date: "2025-05-08", added: [WSO], removed: [] },
    { date: "2026-10-02", added: [], removed: [WSO] },
    { date: "2026-10-13", added: [WSO], removed: [] },
    { date: "2026-11-06", added: [TF], removed: [] },
  ]);
  assert.deepEqual(kinds(union), ["2025-05-08 added +Warrant Service Officer -", "2026-10-02 removed + -Warrant Service Officer", "2026-10-13 added +Warrant Service Officer -", "2026-11-06 model_change +Task Force Model -"]);
});

test("the first models are an addition even when the agency was first listed without one", () => {
  // Allegheny Township PD (PA): listed 2026-11-16 with "Municipality" in the model column, Task Force on 11-19.
  const allegheny = agency("allegheny-township-police-department-pa", "active", [{ date: "2026-11-19", added: [TF], removed: [] }], { first_seen_date: "2026-11-16" });
  assert.deepEqual(kinds(allegheny), ["2026-11-19 added +Task Force Model -"]);
});

test("newest first, then slug", () => {
  const changes = rosterChanges(ALL, "2020-01-01", "2026-12-31");
  for (let i = 1; i < changes.length; i++) {
    const prev = changes[i - 1];
    const cur = changes[i];
    assert.ok(prev.date > cur.date || (prev.date === cur.date && prev.slug <= cur.slug));
  }
});

test("daysBefore walks calendar days in UTC", () => {
  assert.equal(daysBefore("2026-11-10", 30), "2026-10-11");
  assert.equal(daysBefore("2026-03-01", 1), "2026-02-28");
});
