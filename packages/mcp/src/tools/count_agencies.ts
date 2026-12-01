import { historyCarriers } from "shared/timeline";
import { clampLimit, page, ToolError } from "../envelope.ts";
import { daysBefore, rosterChanges } from "../diff.ts";
import { fold } from "../sanitize.ts";
import { rosterSource, siteSource, stateSource, type AgencyRecord, type ToolDef } from "../types.ts";
import { MODEL_ALIASES } from "./search_agencies.ts";
import { defined, stateNext, type Next } from "./next.ts";

type Dimension = "state" | "model" | "agency_type" | "period";
type Period = "month" | "quarter" | "year";

export type CountArgs = {
  measure?: "active" | "added" | "removed";
  group_by?: Dimension[];
  period?: Period;
  since?: string;
  until?: string;
  date_basis?: "roster" | "signed";
  state?: string;
  model?: string;
  agency_type?: string;
  limit?: number;
  cursor?: string;
};

export type CountRow = { period?: string; on?: string; state?: string; model?: string; agency_type?: string; count: number };

export type CountResult = {
  measure: "active" | "added" | "removed";
  date_basis: "roster" | "signed";
  group_by: Dimension[];
  since?: string;
  until: string;
  // Distinct agencies behind the rows, where that is one number: every measure but a series of active counts.
  agencies?: number;
  // Distinct agencies in each period, when the rows split a period further (by model, an agency holding two is in two rows) (#447).
  agencies_by_period?: { period: string; on?: string; agencies: number }[];
  rows: CountRow[];
};

const DIMENSIONS: Dimension[] = ["state", "model", "agency_type", "period"];
const TYPE_LABEL: Record<string, string> = { cou: "County", mun: "Municipality", sta: "State Agency" };
// ICE's file now and then puts something else in the model column; the site shows it as "Model not stated by ICE".
const KNOWN_MODELS = new Set(Object.values(MODEL_ALIASES));
const UNSTATED = "Model not stated by ICE";
const modelLabel = (m: string) => (KNOWN_MODELS.has(m) ? m : UNSTATED);
const typeLabel = (t: string | undefined) => (t ? TYPE_LABEL[fold(t).slice(0, 3)] ?? "Other" : "Not given");

function checkDate(value: unknown, name: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) throw new ToolError(`${name} must be a date, YYYY-MM-DD`);
  return value;
}

const periodOf = (date: string, p: Period) => (p === "year" ? date.slice(0, 4) : p === "month" ? date.slice(0, 7) : `${date.slice(0, 4)}-Q${Math.ceil(Number(date.slice(5, 7)) / 3)}`);

// The last day of each period that overlaps [since, until], the final one cut at until.
function periodEnds(since: string, until: string, p: Period): { period: string; on: string }[] {
  const out: { period: string; on: string }[] = [];
  const d = new Date(`${since.slice(0, 7)}-01T00:00:00Z`);
  const step = p === "month" ? 1 : p === "quarter" ? 3 : 12;
  d.setUTCMonth(p === "year" ? 0 : Math.floor(d.getUTCMonth() / step) * step);
  for (;;) {
    const start = d.toISOString().slice(0, 10);
    if (start > until) break;
    d.setUTCMonth(d.getUTCMonth() + step);
    const end = new Date(d.getTime() - 86_400_000).toISOString().slice(0, 10);
    out.push({ period: periodOf(start, p), on: end < until ? end : until });
  }
  return out;
}

// The models an agency held on a date: its roster history replayed up to then.
// An agency that had left by the date holds none.
function modelsOn(a: AgencyRecord, date: string): string[] {
  if (a.terminated_date && a.terminated_date <= date) return [];
  const held = new Set<string>();
  for (const h of a.history ?? []) {
    if (h.date > date) continue;
    for (const m of h.added) held.add(m);
    for (const m of h.removed) held.delete(m);
  }
  return [...held];
}

const SIGNED_NOTE =
  "signed_date is the earliest signing date ICE's archived rosters list for the agency. ICE lists the date of the agreement in force, so an agency that signed a new agreement shows the later date and can be older than its signed_date; read a period as agreements signed, not agencies joining. Agencies that left before the roster archive begins are not in the data";

export const countAgencies: ToolDef<CountArgs, CountResult> = {
  name: "count_agencies",
  title: "Count agencies by state, model, type or date",
  description:
    "Counts of agencies on ICE's 287(g) roster: on a date (measure active), or joining (added) or leaving (removed) in a range, grouped by any of state, model, agency_type and period. It answers \"how many\", rankings of states and change over time; one call covers a national comparison. Dates are roster snapshot dates unless date_basis is signed. It returns counts, not the agencies themselves.",
  inputSchema: {
    type: "object",
    properties: {
      measure: { type: "string", enum: ["active", "added", "removed"], description: "active (on the roster on a date, the default), added or removed (in the range)" },
      group_by: { type: "array", items: { type: "string", enum: DIMENSIONS }, description: "Omit for one total" },
      period: { type: "string", enum: ["month", "quarter", "year"], description: "Default month; active is counted on each period's last day" },
      since: { type: "string", description: "Start date, YYYY-MM-DD. Default 12 months before until for a series, 30 days for added or removed" },
      until: { type: "string", description: "End date, YYYY-MM-DD. Default the roster snapshot date" },
      date_basis: { type: "string", enum: ["roster", "signed"], description: "roster (default): by snapshot date. signed: by the earliest signing date ICE lists for each agency, which can be a later, re-signed agreement" },
      state: { type: "string", description: "Two-letter code" },
      model: { type: "string", description: "JEM, TFM or WSO" },
      agency_type: { type: "string", description: "County, Municipality or State Agency" },
      limit: { type: "integer", minimum: 1, description: "Page size, default 200, at most 500" },
      cursor: { type: "string", description: "next_cursor from the last page" },
    },
    additionalProperties: false,
  },
  run(args, data, ctx) {
    const notes: string[] = [];
    const limit = clampLimit(args.limit, 200, 500, notes);
    const measure = args.measure ?? "active";
    if (!["active", "added", "removed"].includes(measure)) throw new ToolError("measure must be active, added or removed");
    const basis = args.date_basis ?? "roster";
    if (!["roster", "signed"].includes(basis)) throw new ToolError("date_basis must be roster or signed");
    const group = [...new Set(args.group_by ?? [])];
    for (const g of group) if (!DIMENSIONS.includes(g)) throw new ToolError(`group_by takes ${DIMENSIONS.join(", ")}; ${String(g)} is not one`);
    if (group.length > 3) throw new ToolError("group_by takes at most three dimensions");
    const byPeriod = group.includes("period");
    const period = args.period ?? "month";
    if (!["month", "quarter", "year"].includes(period)) throw new ToolError("period must be month, quarter or year");
    const state = args.state?.toUpperCase();
    if (state && !data.stateNames[state]) throw new ToolError(`state must be a two-letter code; ${args.state} is not one`);
    const model = args.model ? MODEL_ALIASES[fold(args.model)] : undefined;
    if (args.model && !model) throw new ToolError("model must be Jail Enforcement Model, Task Force Model or Warrant Service Officer");
    const type = args.agency_type ? typeLabel(args.agency_type) : undefined;
    if (type === "Other") throw new ToolError("agency_type must be County, Municipality or State Agency");

    const snapshot = data.provenance.roster.snapshot_date;
    let until = args.until ? checkDate(args.until, "until") : snapshot;
    if (until > snapshot) {
      notes.push(`The roster snapshot is dated ${snapshot}; nothing after that date is known, so the count stops there`);
      until = snapshot;
    }
    const ranged = measure !== "active" || byPeriod;
    let since = ranged ? (args.since ? checkDate(args.since, "since") : daysBefore(until, byPeriod ? 365 : 30)) : undefined;
    if (ranged && !args.since) notes.push(`No since given, so the range starts ${since}, ${byPeriod ? "12 months" : "30 days"} before ${until}`);
    if (since && since > until) throw new ToolError(`since (${since}) is after until (${until})`);
    const start = data.historyStart;
    if (basis === "roster" && start) {
      if (measure === "active" && !byPeriod && until < start) throw new ToolError(`The roster archive begins ${start}; who was on the roster on ${until} is not known. date_basis: signed counts by signing date instead`);
      if (since && since < start) {
        notes.push(`The roster archive begins ${start}; ${measure === "active" ? "the series starts there" : `nothing ${measure} before then is recorded, and agencies already on the roster that day are not counted as added`}`);
        if (measure === "active") since = start;
      }
    }

    const pool = historyCarriers([...data.active, ...data.terminated, ...data.pending]).filter((a) => (!state || a.state === state) && (!type || typeLabel(a.agency_type) === type));
    const bySlug = new Map(pool.map((a) => [a.slug, a]));
    // One tally per agency and model; a row's count is the distinct agencies in its cell.
    const cells = new Map<string, { row: Omit<CountRow, "count">; slugs: Set<string> }>();
    const counted = new Set<string>();
    const perPeriod = new Map<string, { period: string; on?: string; slugs: Set<string> }>();
    const tally = (a: AgencyRecord, models: string[], at?: { period: string; on?: string }) => {
      const labeled = [...new Set(models.map(modelLabel))];
      const held = model ? labeled.filter((m) => m === model) : labeled;
      if (model && !held.length) return;
      counted.add(a.slug);
      if (byPeriod && at) {
        let p = perPeriod.get(at.period);
        if (!p) perPeriod.set(at.period, (p = { period: at.period, ...(at.on ? { on: at.on } : {}), slugs: new Set() }));
        p.slugs.add(a.slug);
      }
      for (const m of group.includes("model") ? held : [undefined]) {
        const row: Omit<CountRow, "count"> = {
          ...(byPeriod && at ? { period: at.period, ...(at.on ? { on: at.on } : {}) } : {}),
          ...(group.includes("state") ? { state: a.state } : {}),
          ...(m ? { model: m } : {}),
          ...(group.includes("agency_type") ? { agency_type: typeLabel(a.agency_type) } : {}),
        };
        const key = JSON.stringify(row);
        let cell = cells.get(key);
        if (!cell) cells.set(key, (cell = { row, slugs: new Set() }));
        cell.slugs.add(a.slug);
      }
    };

    if (measure === "active") {
      const heldOn = (a: AgencyRecord, date: string) => {
        if (basis === "roster") return modelsOn(a, date);
        return a.signed_date && a.signed_date <= date && !(a.terminated_date && a.terminated_date <= date) && a.status !== "pending" ? a.models : [];
      };
      const points = byPeriod ? periodEnds(since as string, until, period) : [{ period: "", on: until }];
      for (const at of points) {
        if (byPeriod && !perPeriod.has(at.period)) perPeriod.set(at.period, { period: at.period, on: at.on, slugs: new Set() });
        for (const a of pool) {
          const held = heldOn(a, at.on);
          if (held.length) tally(a, held, at);
        }
        // A period with no one on the roster still belongs in a plain series.
        if (byPeriod && group.length === 1 && !cells.has(JSON.stringify({ period: at.period, on: at.on }))) cells.set(JSON.stringify({ period: at.period, on: at.on }), { row: { period: at.period, on: at.on }, slugs: new Set() });
      }
      if (basis === "signed") notes.push("Counted by signing date: an agency is active from its signed_date until it left the roster. Each is counted under the models it holds now, since earlier models are known only from the roster snapshots", SIGNED_NOTE);
    } else if (basis === "signed" && measure === "added") {
      for (const a of pool) if (a.signed_date && a.signed_date >= (since as string) && a.signed_date <= until) tally(a, a.models, { period: periodOf(a.signed_date, period) });
      notes.push("Counted by the signing date on each record, each agency under the models it holds now", SIGNED_NOTE);
    } else {
      const kind = measure === "added" ? "added" : "removed";
      for (const c of rosterChanges(pool, since as string, until)) {
        // Everyone on the roster the day the archive begins was already there, not added that day.
        if (c.kind !== kind || (kind === "added" && c.date === start)) continue;
        const a = bySlug.get(c.slug);
        if (a) tally(a, (kind === "added" ? c.added : c.removed) ?? [], { period: periodOf(c.date, period) });
      }
      if (basis === "signed") notes.push("Departures have no signing date; removed is dated by the first roster snapshot without the agency either way");
    }
    if (basis === "roster") notes.push(`Dates are those of the archived snapshots of ICE's roster${start ? `, which begin ${start}` : ""}: an agency is added on the first snapshot that lists it, or lists it again after an absence, and removed on the first without it, usually days after the event; one missing from only the last one or two snapshots is pending, not removed. date_basis: signed counts additions by signing date`);

    const rows: CountRow[] = [...cells.values()]
      .map((c) => ({ ...c.row, count: c.slugs.size }))
      .sort((x, y) => (x.period ?? "").localeCompare(y.period ?? "") || y.count - x.count || (x.state ?? "").localeCompare(y.state ?? "") || (x.model ?? "").localeCompare(y.model ?? "") || (x.agency_type ?? "").localeCompare(y.agency_type ?? ""));
    const series = measure === "active" && byPeriod;
    const splitPeriods = byPeriod && group.length > 1;
    const agencies_by_period = splitPeriods ? [...perPeriod.values()].sort((x, y) => x.period.localeCompare(y.period)).map((p) => ({ period: p.period, ...(p.on ? { on: p.on } : {}), agencies: p.slugs.size })) : undefined;
    if (agencies_by_period) notes.push("agencies_by_period gives the distinct agencies in each period; use it for a period's total, since the rows split each period further");
    if (group.includes("model")) notes.push("An agency holding more than one model is counted under each, so the rows can add up to more than the number of agencies");
    if (group.includes("agency_type")) notes.push("agency_type is ICE's label, with 287(g) Watch's corrections and its three spellings of Municipality read as one");
    if (measure === "added" && byPeriod && !group.includes("state") && rows.length) notes.push("A period with no rows had no additions");

    const { rows: pageRows, next_cursor } = page(rows, limit, args.cursor, args as Record<string, unknown>, data.provenance.built);
    const where = state ? ` in ${data.stateNames[state]}` : "";
    const lead = series
      ? `Agencies on the roster${where} on the last day of each ${period}, ${since} to ${until}`
      : `${counted.size} ${counted.size === 1 ? "agency" : "agencies"} ${measure === "active" ? `on the roster on ${until}` : `${measure} ${since} to ${until}`}${where}`;
    notes.unshift(`${lead}; ${rows.length} ${rows.length === 1 ? "row" : "rows"}, ${pageRows.length} on this page`);
    if (rows.some((r) => r.model === UNSTATED)) notes.push(`"${UNSTATED}" is a row where ICE's model column holds something that is not a 287(g) model`);

    const filters = { ...(state ? { state } : {}), ...(model ? { model } : {}), ...(type ? { agency_type: type } : {}) };
    const top = group.includes("state") && !state ? rows.find((r) => r.state)?.state : state;
    const next: Next[] = defined(
      measure !== "active" && counted.size ? { tool: "list_roster_changes", args: { since, until, kind: measure, ...(state ? { state } : {}) }, why: `the ${counted.size} ${counted.size === 1 ? "agency" : "agencies"} ${measure} in that range, by name` } : undefined,
      measure === "active" && !byPeriod && until === snapshot && counted.size && Object.keys(filters).length ? { tool: "search_agencies", args: filters, why: `the ${counted.size} ${counted.size === 1 ? "agency" : "agencies"} counted, by name` } : undefined,
      measure === "active" && !byPeriod ? { tool: "count_agencies", args: { ...filters, group_by: ["period"], period: "quarter", since: daysBefore(until, 730), until }, why: "the same count over the last two years" } : undefined,
      top ? stateNext(data, top) : undefined,
    );
    return {
      data: { measure, date_basis: basis, group_by: group, ...(since ? { since } : {}), until, ...(series ? {} : { agencies: counted.size }), ...(agencies_by_period ? { agencies_by_period } : {}), rows: pageRows },
      as_of: { roster: snapshot },
      sources: [state ? stateSource(ctx, state, data.stateNames[state]) : siteSource(ctx), rosterSource(data.provenance)],
      notes,
      next,
      total: rows.length,
      next_cursor,
    };
  },
};
