#!/usr/bin/env tsx
/**
 * ICE detainer counts from the Deportation Data Project (detainers-latest.parquet,
 * rows where tod_final_program or apprehension_method says 287(g), duplicate_drop_row
 * removed): by state, and by agency only
 * for jails in data/jail_agency_crosswalk.yaml. Why not name matching:
 * docs/AGENCY_MATCHING.md.
 */

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { bump, dateSpan, is287g, monthOf, readParquet, stateAbbr, titleCase, yearOf } from "./lib/ddp";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST_DIR = resolve(__dirname, "../web/static/data/dist");
const OUT_PATH = resolve(__dirname, "data/detainer_stats.json");
const CROSSWALK_PATH = resolve(__dirname, "data/jail_agency_crosswalk.yaml");

type Agency = { slug: string; name: string; state: string };
type DetainerRow = {
  tod_final_program: string | null;
  apprehension_method: string | null;
  facility_state: string | null;
  detention_facility_code: string | null;
  detainer_prepare_date: Date | null;
  detainer_lift_reason: string | null;
  citizenship_country: string | null;
  duplicate_drop_row: boolean | null;
};
type CrosswalkEntry = {
  code: string;
  facility: string;
  state: string;
  agency: string;
  confirmed: boolean;
  note?: string;
};

// Collapses detainer_lift_reason (16 administrative values) into the buckets a
// reader can use; the codebook's point is whether the detainer led to the
// person being booked into ICE detention.
type Outcome = "booked" | "released" | "declined_by_agency" | "pending" | "other";
function classifyOutcome(reason: string | null): Outcome {
  if (!reason) return "pending";
  if (reason === "Booked into Detention") return "booked";
  if (reason === "Detainer Declined by LEA") return "declined_by_agency";
  if (
    [
      "Prosecutorial Discretion",
      "Not Amenable to Removal",
      "Noncitizen Not Amenable to Removal",
      "USC or Presumptive Claim to US Citizenship",
      "Case Closed",
      "Judicial Review",
      "Early Release",
      "No longer in State, Local, or Federal Custody",
    ].includes(reason)
  ) {
    return "released";
  }
  return "other";
}

type Stats = {
  total: number;
  by_year: Record<string, number>;
  by_month: Record<string, number>;
  by_outcome: Record<Outcome, number>;
  by_year_outcome: Record<string, Record<Outcome, number>>;
  by_country: Record<string, number>;
};
const emptyOutcomes = (): Record<Outcome, number> => ({
  booked: 0, released: 0, declined_by_agency: 0, pending: 0, other: 0,
});
const emptyStats = (): Stats => ({
  total: 0, by_year: {}, by_month: {}, by_outcome: emptyOutcomes(), by_year_outcome: {}, by_country: {},
});
function add(stats: Stats, row: DetainerRow): void {
  const year = yearOf(row.detainer_prepare_date);
  const outcome = classifyOutcome(row.detainer_lift_reason);
  stats.total++;
  bump(stats.by_year, year);
  bump(stats.by_month, monthOf(row.detainer_prepare_date));
  stats.by_outcome[outcome]++;
  stats.by_year_outcome[year] ??= emptyOutcomes();
  stats.by_year_outcome[year][outcome]++;
  bump(stats.by_country, titleCase(row.citizenship_country));
}

function loadCrosswalk(agencies: Agency[]): Map<string, string> {
  const entries = parseYaml(readFileSync(CROSSWALK_PATH, "utf8")) as CrosswalkEntry[];
  const bySlug = new Map(agencies.map((a) => [a.slug, a]));
  const byCode = new Map<string, string>();
  for (const e of entries) {
    const agency = bySlug.get(e.agency);
    if (!agency) {
      console.warn(`crosswalk: ${e.code} points at "${e.agency}", which is no longer in the roster; skipped`);
      continue;
    }
    if (agency.state !== e.state) throw new Error(`crosswalk: ${e.code} is in ${e.state} but ${e.agency} is in ${agency.state}`);
    if (byCode.has(e.code + e.state)) throw new Error(`crosswalk: duplicate entry for ${e.code}`);
    if (e.confirmed) byCode.set(e.code + e.state, e.agency);
  }
  console.log(`Crosswalk: ${byCode.size} confirmed of ${entries.length} entries`);
  return byCode;
}

async function main() {
  const agencies: Agency[] = JSON.parse(readFileSync(resolve(DIST_DIR, "agency_index.json"), "utf8"));
  const terminated: Agency[] = JSON.parse(readFileSync(resolve(DIST_DIR, "terminated_agencies.json"), "utf8"));
  const crosswalk = loadCrosswalk([...agencies, ...terminated]);

  const all = await readParquet<DetainerRow>("detainers-latest", [
    "tod_final_program",
    "apprehension_method",
    "facility_state",
    "detention_facility_code",
    "detainer_prepare_date",
    "detainer_lift_reason",
    "citizenship_country",
    "duplicate_drop_row",
  ]);
  const tagged = all.filter((r) => is287g(r.tod_final_program, r.apprehension_method));
  const rows = tagged.filter((r) => !r.duplicate_drop_row);
  if (!tagged.length) throw new Error("no 287(g)-tagged detainer rows; upstream tod_final_program/apprehension_method values changed?");
  console.log(`${tagged.length} 287(g)-tagged detainer rows; ${tagged.length - rows.length} duplicate_drop_row removed; ${rows.length} counted.`);

  const states: Record<string, Stats> = {};
  const agencyStats: Record<string, Stats> = {};
  let unplaced = 0;
  let inAgency = 0;
  for (const row of rows) {
    const st = stateAbbr(row.facility_state);
    if (!st) {
      unplaced++;
      continue;
    }
    add((states[st] ??= emptyStats()), row);
    const slug = row.detention_facility_code ? crosswalk.get(row.detention_facility_code + st) : undefined;
    if (slug) {
      add((agencyStats[slug] ??= emptyStats()), row);
      inAgency++;
    }
  }

  const placed = rows.length - unplaced;
  console.log(`Placed in a state: ${placed} of ${rows.length}; in the ${Object.keys(states).length} states with any.`);
  console.log(`Tied to an agency through the crosswalk: ${inAgency} (${((inAgency / placed) * 100).toFixed(0)}%) across ${Object.keys(agencyStats).length} agencies.`);

  const span = dateSpan(rows.map((r) => r.detainer_prepare_date));
  console.log(`Dates: ${span.first_date} to ${span.last_date}.`);
  const out = {
    generated_at: new Date().toISOString(),
    crosswalk_sha256: createHash("sha256").update(readFileSync(CROSSWALK_PATH)).digest("hex"),
    ...span,
    counted: rows.length,
    duplicates_removed: tagged.length - rows.length,
    unplaced,
    states,
    agencies: agencyStats,
  };
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, JSON.stringify(out, null, 2));
  console.log(`\nWrote ${OUT_PATH}`);
}

main();
