import type { AgencyRecord, McpData } from "../types.ts";
import { daysBefore } from "../diff.ts";
import { rosterChanges } from "../diff.ts";

// A follow-up call the client can make, with the fact that motivates it. People
// ask about a place, not a report, so every answer points one layer deeper and
// one layer wider; `why` is always a count from the data, never advice.
export type Next = { tool: string; args: Record<string, unknown>; why: string };

export function stateNext(data: McpData, abbr: string): Next | undefined {
  const n = data.active.filter((a) => a.state === abbr).length;
  if (!n) return undefined;
  return { tool: "get_state_summary", args: { abbr }, why: `${n} active agencies in ${data.stateNames[abbr] ?? abbr}` };
}

export function countyNext(data: McpData, a: AgencyRecord): Next | undefined {
  if (!a.county_fips) return undefined;
  const others = data.active.filter((x) => x.county_fips === a.county_fips && x.slug !== a.slug).length;
  if (!others) return undefined;
  return { tool: "search_agencies", args: { county_fips: a.county_fips, status: "all" }, why: `${others} other active ${others === 1 ? "agency" : "agencies"} in ${a.county ?? "the same county"}, ${a.state}` };
}

export function recentChangesNext(data: McpData, abbr: string | undefined, days = 90): Next | undefined {
  const until = data.provenance.roster.snapshot_date;
  const since = daysBefore(until, days);
  const pool = [...data.active, ...data.terminated, ...data.pending].filter((a) => !abbr || a.state === abbr);
  const n = rosterChanges(pool, since, until).length;
  if (!n) return undefined;
  const where = abbr ? data.stateNames[abbr] ?? abbr : "the country";
  return { tool: "list_roster_changes", args: { since, ...(abbr ? { state: abbr } : {}) }, why: `${n} roster ${n === 1 ? "change" : "changes"} in ${where} since ${since}` };
}

export function agencyNext(a: { slug: string; name: string; state: string }): Next {
  return { tool: "get_agency", args: { slug: a.slug }, why: `${a.name} (${a.state}) is the only match` };
}

export function defined(...items: (Next | undefined)[]): Next[] {
  return items.filter((n): n is Next => n !== undefined);
}
