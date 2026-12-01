#!/usr/bin/env tsx
/**
 * ICE arrest counts by state from the Deportation Data Project (arrests-latest.parquet,
 * rows where final_program or apprehension_method says 287(g), duplicate_drop_row removed). State only: the
 * table names no agency. See docs/AGENCY_MATCHING.md.
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bump, dateSpan, is287g, monthOf, readParquet, stateAbbr, titleCase, yearOf } from "./lib/ddp";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_PATH = resolve(__dirname, "data/arrest_stats.json");

type ArrestRow = {
  final_program: string | null;
  apprehension_method: string | null;
  apprehension_state_filled_in: string | null;
  apprehension_date: Date | null;
  apprehension_criminality: string | null;
  citizenship_country: string | null;
  duplicate_drop_row: boolean | null;
};

type Criminality = "convicted" | "pending_charges" | "other";
function classifyCriminality(raw: string | null): Criminality {
  if (raw === "1 Convicted Criminal") return "convicted";
  if (raw === "2 Pending Criminal Charges") return "pending_charges";
  return "other";
}

type Stats = {
  total: number;
  by_year: Record<string, number>;
  by_month: Record<string, number>;
  by_criminality: Record<Criminality, number>;
  by_year_criminality: Record<string, Record<Criminality, number>>;
  by_country: Record<string, number>;
};
const emptyCriminality = (): Record<Criminality, number> => ({ convicted: 0, pending_charges: 0, other: 0 });
const emptyStats = (): Stats => ({
  total: 0, by_year: {}, by_month: {}, by_criminality: emptyCriminality(), by_year_criminality: {}, by_country: {},
});

async function main() {
  const all = await readParquet<ArrestRow>("arrests-latest", [
    "final_program",
    "apprehension_method",
    "apprehension_state_filled_in",
    "apprehension_date",
    "apprehension_criminality",
    "citizenship_country",
    "duplicate_drop_row",
  ]);
  const tagged = all.filter((r) => is287g(r.final_program, r.apprehension_method));
  const rows = tagged.filter((r) => !r.duplicate_drop_row);
  if (!tagged.length) throw new Error('no 287(g) arrest rows; upstream final_program/apprehension_method values changed?');
  console.log(`${tagged.length} 287(g) arrest rows; ${tagged.length - rows.length} duplicate_drop_row removed; ${rows.length} counted.`);

  const states: Record<string, Stats> = {};
  let unplaced = 0;
  for (const row of rows) {
    const st = stateAbbr(row.apprehension_state_filled_in);
    if (!st) {
      unplaced++;
      continue;
    }
    const stats = (states[st] ??= emptyStats());
    const year = yearOf(row.apprehension_date);
    const criminality = classifyCriminality(row.apprehension_criminality);
    stats.total++;
    bump(stats.by_year, year);
    bump(stats.by_month, monthOf(row.apprehension_date));
    stats.by_criminality[criminality]++;
    stats.by_year_criminality[year] ??= emptyCriminality();
    stats.by_year_criminality[year][criminality]++;
    bump(stats.by_country, titleCase(row.citizenship_country));
  }
  console.log(`Placed in a state: ${rows.length - unplaced} of ${rows.length} across ${Object.keys(states).length} states.`);

  mkdirSync(dirname(OUT_PATH), { recursive: true });
  const span = dateSpan(rows.map((r) => r.apprehension_date));
  console.log(`Dates: ${span.first_date} to ${span.last_date}.`);
  writeFileSync(OUT_PATH, JSON.stringify({ generated_at: new Date().toISOString(), ...span, counted: rows.length, duplicates_removed: tagged.length - rows.length, unplaced, states }, null, 2));
  console.log(`\nWrote ${OUT_PATH}`);
}

main();
