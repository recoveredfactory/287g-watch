// Shapes of detainer_stats.json and arrest_stats.json, built by
// packages/pipeline/build-detainer-stats.ts and build-arrest-stats.ts from the
// Deportation Data Project. See docs/AGENCY_MATCHING.md for what each level can say.
export type DetainerOutcome = "booked" | "released" | "declined_by_agency" | "pending" | "other";
export type DetainerStats = {
  total: number;
  by_year: Record<string, number>;
  by_month: Record<string, number>;
  by_outcome: Record<DetainerOutcome, number>;
  by_year_outcome: Record<string, Record<DetainerOutcome, number>>;
  by_country: Record<string, number>;
};
// The first and last dates in the data. A DDP release ends mid-month.
export type DataSpan = { first_date: string; last_date: string };

export type DetainerStatsFile = DataSpan & {
  counted: number;
  duplicates_removed: number;
  unplaced: number;
  states: Record<string, DetainerStats>;
  agencies: Record<string, DetainerStats>;
};

export type ArrestCriminality = "convicted" | "pending_charges" | "other";
export type ArrestStats = {
  total: number;
  by_year: Record<string, number>;
  by_month: Record<string, number>;
  by_criminality: Record<ArrestCriminality, number>;
  by_year_criminality: Record<string, Record<ArrestCriminality, number>>;
  by_country: Record<string, number>;
};
export type ArrestStatsFile = DataSpan & {
  counted: number;
  duplicates_removed: number;
  unplaced: number;
  states: Record<string, ArrestStats>;
};

const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);

export const spanWindow = (span: DataSpan, fmt: Intl.DateTimeFormat) => ({
  from: fmt.format(utc(span.first_date)),
  to: fmt.format(utc(span.last_date)),
});

// The calendar months the release covers in full. A release starts and stops
// mid-month, and a part-month's short bar would read as a drop.
export function completeMonths(span: DataSpan): string[] {
  const first = utc(span.first_date);
  const last = utc(span.last_date);
  let y = first.getUTCFullYear();
  let mo = first.getUTCMonth() + 1;
  if (first.getUTCDate() !== 1) mo === 12 ? ((y += 1), (mo = 1)) : (mo += 1);
  let ly = last.getUTCFullYear();
  let lmo = last.getUTCMonth() + 1;
  const lastIsMonthEnd = new Date(last.getTime() + 864e5).getUTCMonth() !== last.getUTCMonth();
  if (!lastIsMonthEnd) lmo === 1 ? ((ly -= 1), (lmo = 12)) : (lmo -= 1);
  const out: string[] = [];
  while (y < ly || (y === ly && mo <= lmo)) {
    out.push(`${y}-${String(mo).padStart(2, "0")}`);
    mo === 12 ? ((y += 1), (mo = 1)) : (mo += 1);
  }
  return out;
}
