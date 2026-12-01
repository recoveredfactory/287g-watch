import { clampLimit, page, ToolError } from "../envelope.ts";
import { rosterChanges, summarize, type ChangeKind, type RosterChange } from "../diff.ts";
import { agencyPage, rosterSource, siteSource, stateSource, type ToolDef } from "../types.ts";
import { agencyNext, defined, stateNext } from "./next.ts";

export type ChangesArgs = { since: string; until?: string; state?: string; kind?: ChangeKind | "all"; limit?: number; cursor?: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function checkDate(value: unknown, name: string): string {
  if (typeof value !== "string" || !DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new ToolError(`${name} must be a date written YYYY-MM-DD`);
  }
  return value;
}

export const listRosterChanges: ToolDef<ChangesArgs, { summary: ReturnType<typeof summarize>; changes: (RosterChange & { page: string })[] }> = {
  name: "list_roster_changes",
  title: "Roster changes since a date",
  description:
    "Agencies that joined ICE's 287(g) roster, left it, or changed models between two dates (inclusive), newest first, each with its page. Dates are roster snapshot dates and can trail the real change by days or weeks: added is the first snapshot listing the agency, removed the first without it.",
  inputSchema: {
    type: "object",
    properties: {
      since: { type: "string", description: "Start date, YYYY-MM-DD (inclusive)" },
      until: { type: "string", description: "End date, YYYY-MM-DD (inclusive); default the roster snapshot date" },
      state: { type: "string", description: "Two-letter state or territory code" },
      kind: { type: "string", enum: ["added", "removed", "model_change", "all"], description: "Default all" },
      limit: { type: "integer", minimum: 1, description: "Page size, default 100, at most 200" },
      cursor: { type: "string", description: "next_cursor from the last page" },
    },
    required: ["since"],
    additionalProperties: false,
  },
  run(args, data, ctx) {
    const notes: string[] = [];
    const since = checkDate(args.since, "since");
    const until = args.until ? checkDate(args.until, "until") : data.provenance.roster.snapshot_date;
    if (since > until) throw new ToolError(`since (${since}) is after until (${until})`);
    const state = args.state?.toUpperCase();
    if (state && !data.stateNames[state]) throw new ToolError(`state must be a two-letter code; ${args.state} is not one`);
    const kind = args.kind ?? "all";
    const limit = clampLimit(args.limit, 100, 200, notes);

    const pool = [...data.active, ...data.terminated, ...data.pending].filter((a) => !state || a.state === state);
    const all = rosterChanges(pool, since, until);
    const changes = kind === "all" ? all : all.filter((c) => c.kind === kind);
    const { rows, next_cursor } = page(changes, limit, args.cursor, args as Record<string, unknown>, data.provenance.built);
    if (until > data.provenance.roster.snapshot_date) notes.push(`The roster snapshot is dated ${data.provenance.roster.snapshot_date}; nothing after that date is known yet`);
    notes.unshift(`${changes.length} ${kind === "all" ? "changes" : `${kind} changes`} between ${since} and ${until}; ${rows.length} on this page`);
    if (kind !== "all") notes.push(`summary counts every kind of change in the range; changes holds only kind ${kind}`);
    const next = defined(changes.length === 1 ? agencyNext(changes[0]) : undefined, state ? stateNext(data, state) : undefined);
    return {
      data: { summary: summarize(all), changes: rows.map((c) => ({ ...c, page: agencyPage(ctx, c.slug) })) },
      as_of: { roster: data.provenance.roster.snapshot_date },
      sources: [state ? stateSource(ctx, state, data.stateNames[state]) : siteSource(ctx), rosterSource(data.provenance)],
      notes,
      next,
      total: changes.length,
      next_cursor,
    };
  },
};
