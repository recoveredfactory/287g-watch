import { clampLimit, page, ToolError, type Source } from "../envelope.ts";
import { siteSource, stateSource, type IceRecordKind, type IceRecords, type IceStateCounts, type McpData, type ToolDef } from "../types.ts";
import { defined, stateNext, type Next } from "./next.ts";

type Dimension = "state" | "period" | "outcome" | "criminality";
type Period = "month" | "year";

export type IceCountArgs = {
  record: IceRecordKind;
  group_by?: Dimension[];
  period?: Period;
  state?: string;
  since?: string;
  until?: string;
  limit?: number;
  cursor?: string;
};

export type IceCountRow = { period?: string; partial?: true; state?: string; outcome?: string; criminality?: string; count: number };

export type IceCountResult = {
  record: IceRecordKind;
  group_by: Dimension[];
  // The months counted, first and last, YYYY-MM.
  since: string;
  until: string;
  // The dates the release itself covers.
  release: { first_date: string; last_date: string };
  records: number;
  // Months the range touches that the release covers only in part: counted in records, left out of a monthly series (#447).
  left_out?: { months: string[]; records: number };
  rows: IceCountRow[];
};

const DIMENSIONS: Dimension[] = ["state", "period", "outcome", "criminality"];
// The site's own wording for each group.
const OUTCOME: Record<string, string> = {
  booked: "Booked into ICE detention",
  released: "Released without transfer to ICE",
  declined_by_agency: "Declined by the jail's agency",
  pending: "Outcome not yet recorded",
  other: "Lifted for another reason",
};
const CRIMINALITY: Record<string, string> = { convicted: "Convicted criminal", pending_charges: "Pending criminal charges", other: "Other immigration violation" };
const MONTH = /^\d{4}-\d{2}$/;

const nextDay = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

// A release starts and stops mid-month. A month it covers only in part is left
// out of a monthly series, as on the site: a short month reads as a drop.
export function partialMonths(file: IceRecords): Set<string> {
  const out = new Set<string>();
  if (!file.first_date.endsWith("-01")) out.add(file.first_date.slice(0, 7));
  if (nextDay(file.last_date).slice(0, 7) === file.last_date.slice(0, 7)) out.add(file.last_date.slice(0, 7));
  return out;
}

// The last month the release covers in full, with a state's count for it.
export function latestFullMonth(file: IceRecords, counts: IceStateCounts): { month: string; count: number } | undefined {
  const partial = partialMonths(file);
  const last = file.last_date.slice(0, 7);
  const month = partial.has(last) ? previousMonth(last) : last;
  return month >= file.first_date.slice(0, 7) && !partial.has(month) ? { month, count: counts.by_month[month] ?? 0 } : undefined;
}

function previousMonth(m: string): string {
  const [y, mo] = m.split("-").map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
}

function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, mo] = from.split("-").map(Number);
  for (;;) {
    const m = `${y}-${String(mo).padStart(2, "0")}`;
    if (m > to) break;
    out.push(m);
    mo === 12 ? ((y += 1), (mo = 1)) : (mo += 1);
  }
  return out;
}

function readMonth(value: unknown, name: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}(-\d{2})?$/.test(value) || Number.isNaN(Date.parse(`${value.slice(0, 7)}-01T00:00:00Z`))) throw new ToolError(`${name} must be a month or a date, YYYY-MM or YYYY-MM-DD`);
  return value.slice(0, 7);
}

export function ddpSource(data: McpData, kind: IceRecordKind): Source {
  const d = data.provenance.datasets[kind];
  const s = d?.sources[0];
  return {
    title: `${s?.title ?? "ICE detainer and arrest records, released under FOIA litigation"}${d?.as_of ? `, through ${d.as_of}` : ""}`,
    url: s?.url ?? "https://deportationdata.org",
    publisher: s?.publisher ?? "Deportation Data Project (UC Berkeley Law and UCLA)",
  };
}

const WHAT: Record<IceRecordKind, string> = {
  detainers:
    "A detainer asks a jail or prison to hold someone up to 48 hours past their release so ICE can take custody. Each is counted in the state of the jail it was sent to, whoever made the arrest; these are requests, not convictions",
  arrests:
    "These are arrests ICE recorded as made through the 287(g) program, counted in the state where ICE says the arrest happened. ICE's records do not say which local agency made each arrest. The count is a floor: jail-based 287(g) activity is often filed under other programs, such as the Criminal Alien Program",
};

export const countIceRecords: ToolDef<IceCountArgs, IceCountResult> = {
  name: "count_ice_records",
  title: "Count ICE detainers or arrests recorded under 287(g), by state and date",
  description:
    "How much the agreements are used: ICE's own detainer or arrest records tagged 287(g), from the Deportation Data Project, grouped by state, period, and outcome (detainers) or criminality (arrests). State level only: there is no count for a sheriff's office, police department or county, and no individual record. One call answers a national ranking or a state's trend; the notes say what the counts cover.",
  inputSchema: {
    type: "object",
    properties: {
      record: { type: "string", enum: ["detainers", "arrests"], description: "detainers (holds requested of a jail, by its state) or arrests (made through 287(g), by the state ICE gives)" },
      group_by: { type: "array", items: { type: "string", enum: DIMENSIONS }, description: "Omit for one total; outcome is for detainers, criminality for arrests" },
      period: { type: "string", enum: ["month", "year"], description: "Default month; outcome and criminality are by year only" },
      state: { type: "string", description: "Two-letter code" },
      since: { type: "string", description: "First month, YYYY-MM. Default the start of the release" },
      until: { type: "string", description: "Last month, YYYY-MM. Default the end of the release" },
      limit: { type: "integer", minimum: 1, description: "Page size, default 200, at most 500" },
      cursor: { type: "string", description: "next_cursor from the last page" },
    },
    required: ["record"],
    additionalProperties: false,
  },
  run(args, data, ctx) {
    const notes: string[] = [];
    const limit = clampLimit(args.limit, 200, 500, notes);
    const kind = args.record;
    if (kind !== "detainers" && kind !== "arrests") throw new ToolError("record must be detainers or arrests");
    const file = data.iceRecords?.[kind];
    if (!file) throw new ToolError(`ICE ${kind === "detainers" ? "detainer" : "arrest"} counts are not part of this build of the data; the roster tools are unaffected`);
    const group = [...new Set(args.group_by ?? [])];
    for (const g of group) if (!DIMENSIONS.includes(g)) throw new ToolError(`group_by takes ${DIMENSIONS.join(", ")}; ${String(g)} is not one`);
    const category = kind === "detainers" ? "outcome" : "criminality";
    const wrong = kind === "detainers" ? "criminality" : "outcome";
    if (group.includes(wrong)) throw new ToolError(`${wrong} belongs to ${kind === "detainers" ? "arrests" : "detainers"}; group ${kind} by ${category}`);
    const byCategory = group.includes(category);
    const byPeriod = group.includes("period");
    const period = args.period ?? (byCategory ? "year" : "month");
    if (period !== "month" && period !== "year") throw new ToolError("period must be month or year");
    if (byCategory && byPeriod && period === "month") throw new ToolError(`${category} is recorded by year, not by month; use period: year`);
    const state = args.state?.toUpperCase();
    if (state && !data.stateNames[state]) throw new ToolError(`state must be a two-letter code; ${args.state} is not one`);

    const first = file.first_date.slice(0, 7);
    const last = file.last_date.slice(0, 7);
    let since = args.since ? readMonth(args.since, "since") : first;
    let until = args.until ? readMonth(args.until, "until") : last;
    if (since > until) throw new ToolError(`since (${since}) is after until (${until})`);
    if (until < first || since > last) throw new ToolError(`The release covers ${file.first_date} to ${file.last_date}; nothing is recorded for ${since} to ${until}`);
    if (since < first || until > last) {
      notes.push(`The release covers ${file.first_date} to ${file.last_date}; the count is cut to those dates`);
      if (since < first) since = first;
      if (until > last) until = last;
    }
    if (byCategory && (since.slice(5) !== "01" || until.slice(5) !== "12") && (args.since || args.until)) {
      notes.push(`${category} is recorded by year, so the range is read as the whole years ${since.slice(0, 4)} to ${until.slice(0, 4)}`);
    }
    if (byCategory) {
      since = `${since.slice(0, 4)}-01` < first ? first : `${since.slice(0, 4)}-01`;
      until = `${until.slice(0, 4)}-12` > last ? last : `${until.slice(0, 4)}-12`;
    }

    const partial = partialMonths(file);
    const months = monthsBetween(since, until);
    const yearsCut = new Set<string>();
    for (const y of new Set(months.map((m) => m.slice(0, 4)))) {
      const whole = monthsBetween(`${y}-01`, `${y}-12`);
      if (whole.some((m) => m < since || m > until || partial.has(m))) yearsCut.add(y);
    }
    const labels = kind === "detainers" ? OUTCOME : CRIMINALITY;
    const states = Object.entries(file.states).filter(([abbr]) => !state || abbr === state);
    const cells = new Map<string, IceCountRow>();
    const add = (row: Omit<IceCountRow, "count">, n: number) => {
      const key = JSON.stringify(row);
      const cell = cells.get(key);
      if (cell) cell.count += n;
      else cells.set(key, { ...row, count: n });
    };
    let records = 0;
    let leftOut = 0;
    for (const [abbr, counts] of states) {
      const where = group.includes("state") ? { state: abbr } : {};
      if (byCategory) {
        const byYear = (kind === "detainers" ? counts.by_year_outcome : counts.by_year_criminality) ?? {};
        for (const y of new Set(months.map((m) => m.slice(0, 4)))) {
          for (const [k, n] of Object.entries(byYear[y] ?? {})) {
            records += n;
            add({ ...(byPeriod ? { period: y, ...(yearsCut.has(y) ? { partial: true as const } : {}) } : {}), ...where, [category]: labels[k] ?? k }, n);
          }
        }
        continue;
      }
      for (const m of months) {
        const n = counts.by_month[m] ?? 0;
        records += n;
        if (!byPeriod) add(where, n);
        else if (period === "year") add({ period: m.slice(0, 4), ...(yearsCut.has(m.slice(0, 4)) ? { partial: true as const } : {}), ...where }, n);
        else if (partial.has(m)) leftOut += n;
        else if (n || !group.includes("state")) add({ period: m, ...where }, n);
      }
    }
    // A state or an outcome with nothing in the range has no row; an empty month in a plain series does.
    const rows = [...cells.values()]
      .filter((r) => r.count > 0 || (byPeriod && !byCategory && !group.includes("state")))
      .sort((x, y) => (x.period ?? "").localeCompare(y.period ?? "") || y.count - x.count || (x.state ?? "").localeCompare(y.state ?? ""));

    const noun = kind === "detainers" ? (records === 1 ? "detainer" : "detainers") : records === 1 ? "arrest" : "arrests";
    const where = state ? ` in ${data.stateNames[state]}` : "";
    const { rows: pageRows, next_cursor } = page(rows, limit, args.cursor, args as Record<string, unknown>, data.provenance.built);
    notes.unshift(`${records.toLocaleString("en-US")} ${noun} recorded under 287(g)${where}, ${since} to ${until}; ${rows.length} ${rows.length === 1 ? "row" : "rows"}, ${pageRows.length} on this page`);
    notes.push(WHAT[kind]);
    notes.push(
      `A record counts as 287(g) if either ICE's program field or its apprehension-method field says 287(g); ICE often files a 287(g) case under another program. Likely duplicates, as flagged by the Deportation Data Project, are removed (${file.duplicates_removed.toLocaleString("en-US")} in this release)`,
    );
    notes.push(`The release covers ${file.first_date} to ${file.last_date}, and the roster snapshot is dated ${data.provenance.roster.snapshot_date}: agencies that joined after ${file.last_date} have no records here yet`);
    if (byPeriod && period === "month" && months.some((m) => partial.has(m))) {
      notes.push(`${[...partial].filter((m) => months.includes(m)).join(" and ")} ${partial.size > 1 ? "are" : "is"} covered only in part by the release and left out of the rows (${leftOut.toLocaleString("en-US")} ${leftOut === 1 ? "record" : "records"}); records counts ${leftOut === 1 ? "it" : "them"}, and left_out gives the months and the count`);
    }
    if (rows.some((r) => r.partial)) notes.push("A row marked partial covers only part of its year: the release or the range asked for starts or stops inside it. Do not compare it with a full year");
    if (byCategory && kind === "detainers") notes.push("Outcomes are 287(g) Watch's grouping of ICE's lift reasons. A recent detainer often has no outcome recorded yet");
    if (byCategory && kind === "arrests") notes.push("criminality is ICE's own label for the person arrested, as ICE recorded it");
    if (!state && file.unplaced) notes.push(`${file.unplaced} ${file.unplaced === 1 ? "record names" : "records name"} no state in the whole release and ${file.unplaced === 1 ? "is" : "are"} in no state's count`);
    notes.push(`No agency, jail or county is named in these counts, and no individual record is held. ${kind === "detainers" ? "A count by jail is not published yet" : "ICE's arrest records name no agency"}`);

    const top = state ?? (group.includes("state") ? rows.find((r) => r.state)?.state : undefined);
    const other: IceRecordKind = kind === "detainers" ? "arrests" : "detainers";
    const next: Next[] = defined(
      top && !byPeriod ? { tool: "count_ice_records", args: { record: kind, state: top, group_by: ["period"] }, why: `${data.stateNames[top]}'s ${kind} month by month` } : undefined,
      !byCategory ? { tool: "count_ice_records", args: { record: kind, ...(top ? { state: top } : {}), group_by: ["period", category], period: "year" }, why: kind === "detainers" ? "what became of the detainers, by year" : "ICE's criminality label for those arrested, by year" } : undefined,
      data.iceRecords?.[other] ? { tool: "count_ice_records", args: { record: other, ...(top ? { state: top } : {}), ...(group.length ? { group_by: group.filter((g) => g !== category) } : {}) }, why: `the ${other} ICE recorded under 287(g) over the same dates` } : undefined,
      top ? stateNext(data, top) : undefined,
    );
    const cut = byPeriod && period === "month" ? [...partial].filter((m) => months.includes(m)).sort() : [];
    return {
      data: { record: kind, group_by: group, since, until, release: { first_date: file.first_date, last_date: file.last_date }, records, ...(cut.length ? { left_out: { months: cut, records: leftOut } } : {}), rows: pageRows },
      as_of: { [kind]: file.last_date },
      sources: [state ? stateSource(ctx, state, data.stateNames[state]) : siteSource(ctx), ddpSource(data, kind)],
      notes,
      next,
      total: rows.length,
      next_cursor,
    };
  },
};
