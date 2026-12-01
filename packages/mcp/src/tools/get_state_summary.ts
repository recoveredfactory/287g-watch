import { DataError } from "../errors.ts";
import { ToolError, type Source } from "../envelope.ts";
import { daysBefore, rosterChanges, summarize } from "../diff.ts";
import { htmlToText } from "../sanitize.ts";
import { agencyPage, rosterSource, statePage, stateSource, type ToolDef } from "../types.ts";
import { dayToDate, routeStates } from "shared/interstates";
import { ddpSource, latestFullMonth } from "./count_ice_records.ts";
import { explorerPage, frac, interstateFigures, interstateNotes, interstateSources, parentNote } from "./get_interstate.ts";
import { defined, type Next } from "./next.ts";

export type StateArgs = { abbr: string; lang?: "en" | "es" };

export type StateSummary = {
  abbr: string;
  name: string;
  page: string;
  active: number;
  terminated: number;
  pending: number;
  by_primary_model: Record<string, number>;
  by_model: Record<string, number>;
  by_type: Record<string, number>;
  coverage?: { local_le_agencies: number; participating: number; pct: number; population_served: number; state_local_population: number; has_state_patrol: boolean };
  // The same figures for the whole roster, computed here so a client quotes them instead of doing arithmetic (#412).
  national: {
    active: number;
    share_of_active: number;
    // 1 is the state with the most active agencies; ties share a rank. Null for a state with none: unranked, not last (#491).
    rank: number | null;
    // States and territories (Puerto Rico, Guam…) with at least one active agency.
    states_and_territories_with_agreements: number;
    primary_model_share: Record<string, { state: number; national: number }>;
    coverage_pct?: number;
    ice_records?: Partial<Record<"detainers" | "arrests", { total: number; share: number }>>;
  };
  changes_30d: ReturnType<typeof summarize> & { since: string; until: string };
  state_law?: { stance: string; description?: string };
  // From the interstates explorer, each figure beside the lower 48's; absent for a state with no interstate on its map.
  interstates?: {
    page: string;
    miles: { state: number; national: number };
    // Share of interstate length where officers can make immigration arrests on patrol under a Task Force agreement, state patrol included.
    task_force: { state: number; national: number };
    // Share where a county or town agency has an agreement of any type, state patrol left out.
    local_any: { state: number; national: number };
    // The state patrol, when its statewide Task Force agreement counts; patrol_states is how many states have one.
    patrol?: { name: string; page: string; task_force_since: string };
    patrol_states: number;
  };
  // ICE's own records tagged 287(g), counted by state (Deportation Data Project).
  ice_records?: Partial<Record<"detainers" | "arrests", { total: number; first_date: string; last_date: string; latest_full_month?: { month: string; count: number } }>>;
  news_brief?: {
    lang: "en" | "es";
    built_at: string;
    // Left out when the brief is stale; withheld then says why.
    tldr?: string;
    withheld?: string;
    page: string;
    // The press coverage the brief links, newest first.
    cited?: CitedArticle[];
  };
};

export type CitedArticle = { title: string; url: string; publisher?: string; date?: string };

// A brief older than this, or older than the state's latest roster change, has
// its prose withheld: its counts and "latest" claims can no longer be trusted.
// The articles it cites are dated one by one, so they are still returned.
export const BRIEF_MAX_AGE_DAYS = 90;
const MAX_CITED = 20;

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

const ratio = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 1000 : 0);

const count = (xs: string[]) => {
  const out: Record<string, number> = {};
  for (const x of xs) out[x] = (out[x] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
};

// The site's own wording for the three stances.
const LAW_STANCE: Record<string, string> = { pro: "State law backs 287(g)", anti: "State law limits 287(g)", none: "No statewide 287(g) law" };

export const getStateSummary: ToolDef<StateArgs, StateSummary> = {
  name: "get_state_summary",
  title: "State summary",
  description:
    "One state's 287(g) picture: active, terminated and pending counts; the mix by model and agency type; coverage of the state's local law enforcement; national, the state's share, rank and mix against the whole roster, computed here; roster changes in the last 30 days; ice_records, ICE's 287(g) detainers and arrests in the state; interstates, the share of the state's interstate miles under Task Force coverage beside the national share; and the site's news brief (lang en or es) with the press it cites (news_brief.cited).",
  inputSchema: {
    type: "object",
    properties: {
      abbr: { type: "string", description: "Two-letter state or territory code" },
      lang: { type: "string", enum: ["en", "es"], description: "Language of the news brief, default en" },
    },
    required: ["abbr"],
    additionalProperties: false,
  },
  async run(args, data, ctx) {
    const abbr = String(args.abbr ?? "").toUpperCase();
    const name = data.stateNames[abbr];
    if (!name) throw new ToolError(`abbr must be a two-letter state or territory code; ${args.abbr} is not one`);
    const lang = args.lang ?? "en";
    const active = data.active.filter((a) => a.state === abbr);
    const terminated = data.terminated.filter((a) => a.state === abbr);
    const pending = data.pending.filter((a) => a.state === abbr);
    const until = data.provenance.roster.snapshot_date;
    const since = daysBefore(until, 30);
    const changes = rosterChanges([...active, ...terminated, ...pending], since, until);
    const meta = data.stateMeta.get(abbr);
    const page = statePage(ctx, abbr, lang);
    const sources: Source[] = [stateSource(ctx, abbr, name, lang), rosterSource(data.provenance)];
    const as_of: Record<string, string> = { roster: until };
    const notes: string[] = [];
    if (meta) {
      sources.push({ title: "FBI Law Enforcement Employees data (count of local agencies and population)", url: "https://cde.ucr.cjis.gov/LATEST/webapp/#/pages/downloads", publisher: "FBI Criminal Justice Information Services" });
    }

    const summary: StateSummary = {
      abbr,
      name,
      page,
      active: active.length,
      terminated: terminated.length,
      pending: pending.length,
      by_primary_model: count(active.flatMap((a) => (a.primary_model ? [a.primary_model] : []))),
      by_model: count(active.flatMap((a) => a.models)),
      by_type: count(active.flatMap((a) => (a.agency_type ? [a.agency_type] : []))),
      coverage: meta ? { local_le_agencies: meta.local_le_agencies, participating: meta.participating, pct: Math.round(meta.pct * 1000) / 1000, population_served: meta.population_served, state_local_population: meta.state_local_population, has_state_patrol: meta.has_state_patrol } : undefined,
      national: nationalFigures(abbr, active.length, data),
      changes_30d: { ...summarize(changes), since, until },
    };

    const law = data.legislation?.get(abbr);
    if (law) {
      summary.state_law = { stance: LAW_STANCE[law.stance] ?? law.stance, description: law.description };
      const lawAsOf = data.provenance.datasets.legislation?.as_of;
      if (lawAsOf) as_of.legislation = lawAsOf;
      notes.push("state_law is 287(g) Watch's own reading of enacted statewide law, kept by hand: whether it backs the agreements, limits them or is silent. It is a summary; quote the statute, not this, for what the law requires");
    }

    const iceNext: Next[] = [];
    const newsNext: Next[] = [];
    const interstateNext: Next[] = [];
    for (const kind of ["detainers", "arrests"] as const) {
      const file = data.iceRecords?.[kind];
      if (!file) continue;
      const counts = file.states[abbr];
      (summary.ice_records ??= {})[kind] = { total: counts?.total ?? 0, first_date: file.first_date, last_date: file.last_date, latest_full_month: counts ? latestFullMonth(file, counts) : undefined };
      as_of[kind] = file.last_date;
      if (!sources.some((x) => x.url === ddpSource(data, kind).url)) sources.push(ddpSource(data, kind));
      if (counts?.total) iceNext.push({ tool: "count_ice_records", args: { record: kind, state: abbr, group_by: ["period"] }, why: `${counts.total.toLocaleString("en-US")} ${kind} ICE recorded under 287(g) in ${name}, ${file.first_date} to ${file.last_date}, month by month` });
    }
    const nat = summary.national;
    for (const kind of ["detainers", "arrests"] as const) {
      const file = data.iceRecords?.[kind];
      if (!file || !summary.ice_records?.[kind]) continue;
      const total = Object.values(file.states).reduce((n, c) => n + c.total, 0);
      (nat.ice_records ??= {})[kind] = { total, share: ratio(summary.ice_records[kind]!.total, total) };
    }
    notes.push(
      nat.rank === null
        ? `Lead with these figures and set them against national, which has the comparisons already computed: ${name} has no active agencies on the roster, so it is unranked; ${nat.states_and_territories_with_agreements} states and territories have any. Do not give it a rank. Quote the figures as given rather than recomputing; shares are fractions of 1`
        : `Lead with these figures and set them against national, which has the comparisons already computed: ${name} has ${active.length.toLocaleString("en-US")} of the ${nat.active.toLocaleString("en-US")} active agencies on the roster (${(nat.share_of_active * 100).toFixed(1)}%), ranking ${nat.rank} of the ${nat.states_and_territories_with_agreements} states and territories with any. Quote them as given rather than recomputing; shares are fractions of 1`,
    );
    if (summary.ice_records) {
      notes.push(
        `ice_records counts ICE's own records tagged 287(g) in ${name}, from the Deportation Data Project's FOIA releases: detainers by the state of the jail they were sent to, arrests by the state ICE gives. Arrests are a floor, since jail-based 287(g) activity is often filed under other programs. The release stops months before the roster snapshot, so set these beside the roster only up to last_date. They are state counts: ICE's records name no agency for an arrest, and a count by jail is not published yet`,
      );
    }

    if (data.interstates) {
      let model: Awaited<ReturnType<typeof data.interstates>>["model"] | null = null;
      try {
        model = (await data.interstates()).model;
      } catch (e) {
        if (!(e instanceof DataError)) throw e;
        notes.push(`Interstate coverage could not be fetched (${e.message}); the roster figures are unaffected`);
      }
      if (model && !model.states.includes(abbr)) {
        notes.push(`${name} has no interstate on 287(g) Watch's interstates map, which covers the lower 48 states and the District of Columbia, so interstates is left out`);
      } else if (model) {
        const f = interstateFigures(model);
        const ss = f.states[abbr];
        const p = model.patrols[abbr];
        summary.interstates = {
          page: explorerPage(ctx, `state=${abbr}`),
          miles: { state: Math.round(f.miles[abbr]), national: Math.round(f.national.miles) },
          task_force: { state: frac(ss.tf), national: frac(f.national.tf) },
          local_any: { state: frac(ss.local), national: frac(f.national.local) },
          patrol: ss.patrol ? { name: p.name, page: agencyPage(ctx, p.slug), task_force_since: dayToDate(model, p.day).toISOString().slice(0, 10) } : undefined,
          patrol_states: f.national.patrolStates,
        };
        as_of.interstates = model.asOf;
        for (const src of interstateSources(data, ctx, `state=${abbr}`)) if (!sources.some((x) => x.url === src.url)) sources.push(src);
        const ix = summary.interstates;
        const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
        notes.push(
          `interstates: ${pct(ix.task_force.state)} of ${name}'s ${ix.miles.state.toLocaleString("en-US")} interstate miles run where state or local officers can make immigration arrests on patrol through a 287(g) Task Force agreement${ss.patrol ? `, counting the ${ss.patrol}'s statewide agreement` : ""}, against ${pct(ix.task_force.national)} in the lower 48 (${model.asOf}). County and town agencies with any type of agreement cover ${pct(ix.local_any.state)} (${pct(ix.local_any.national)} nationally). interstates.page opens the explorer on ${name}`,
          ...interstateNotes(model),
        );
        const parents = ss.patrol ? parentNote(model, [abbr]) : undefined;
        if (parents) notes.push(parents);
        const longest = model.routes
          .filter((r) => r.main)
          .map((r) => ({ r: r.r, mi: routeStates(r, f.tf).find((x) => x.st === abbr)?.mi ?? 0 }))
          .sort((a, b) => b.mi - a.mi)[0];
        if (longest?.mi) interstateNext.push({ tool: "get_interstate", args: { route: longest.r }, why: `${longest.r} runs ${Math.round(longest.mi)} mi in ${name}, more than any other interstate there: its coverage state by state and the agencies along it` });
      }
    }
    if (meta && meta.participating !== active.length) {
      notes.push(`coverage.participating (${meta.participating}) counts only county and municipal agencies matched to an FBI record, once each; active (${active.length}) is every row on ICE's roster for ${name}, including state agencies, agencies with no FBI match and second rows for one agency`);
    }

    let fetched: Awaited<ReturnType<typeof data.news>>;
    try {
      fetched = await data.news(abbr);
    } catch (e) {
      if (!(e instanceof DataError)) throw e;
      fetched = null;
      notes.push(`The state's news brief could not be fetched (${e.message}); the roster figures are unaffected`);
    }
    let datasets: Record<string, { file: string; as_of: string | null; sha256: string }> | undefined;
    if (fetched) {
      const { brief } = fetched;
      const { text, links } = htmlToText(brief[lang].tldr_html);
      const built = brief.built_at.slice(0, 10);
      // Counted the way changes_30d is, so a pending agency's drop does not stale the brief.
      const lastChange = rosterChanges([...active, ...terminated, ...pending], "0000-01-01", until)[0]?.date;
      const age = daysBetween(built, until);
      const withheld =
        lastChange && lastChange > built
          ? `Built ${built}, before the latest roster change in ${name} (${lastChange})`
          : age > BRIEF_MAX_AGE_DAYS
            ? `Built ${built}, ${age} days before the roster snapshot`
            : undefined;

      const articles = new Map((brief.internal?.relevant_articles ?? []).flatMap((x) => (x.Link ? [[x.Link, x] as const] : [])));
      const seen = new Set<string>();
      const cited: CitedArticle[] = [];
      for (const l of htmlToText(brief[lang].summary_html).links) {
        if (seen.has(l.url)) continue;
        seen.add(l.url);
        const art = articles.get(l.url);
        cited.push({ title: art?.Title || l.text || l.url, url: l.url, publisher: art?.Publication || safeHost(l.url), date: art?.Date?.slice(0, 10) });
      }
      // The composer ranks what the brief relies on, original local reporting first (#448); briefs built before that go newest first.
      const rank = new Map((brief.internal?.cited_sources ?? []).flatMap((x) => (x.url && typeof x.rank === "number" ? [[x.url, x.rank] as const] : [])));
      cited.sort((x, y) => (rank.get(x.url) ?? Infinity) - (rank.get(y.url) ?? Infinity) || (y.date ?? "").localeCompare(x.date ?? ""));

      summary.news_brief = { lang, built_at: built, tldr: withheld ? undefined : text, withheld, page, cited: cited.slice(0, MAX_CITED) };
      as_of.news = built;
      datasets = { news: { file: fetched.file, as_of: built, sha256: fetched.sha256 } };
      if (!withheld) for (const l of links) sources.push({ title: l.text || l.url, url: l.url, publisher: safeHost(l.url) });
      if (withheld) {
        notes.push(`287(g) Watch's news brief for ${name} is not returned: ${withheld.charAt(0).toLowerCase()}${withheld.slice(1)}, so its counts and "latest" claims may be out of date. Use the roster figures in this answer for counts${cited.length ? "; news_brief.cited has the press coverage the brief cited, each with its own date" : ""}. The brief itself is on the state page`);
      } else {
        notes.push("The news brief is AI-drafted prose summarizing cited press coverage. Software chose and checked its sources (tagged to the state, dated, original local reporting first, each factual sentence tied to an article); no editor reviewed them, so read an article before relying on it");
      }
      notes.push("The English and Spanish briefs are written separately and can cite different articles; call again with the other lang to see the rest");
      const pool = brief.internal?.relevant_articles ?? [];
      const spanish = pool.filter((x) => x.Lang === "es").length;
      // The count is the brief's own article list as of its build; list_news reads the newer pool, so it is not called "the full list" (#450).
      if (pool.length) newsNext.push({ tool: "list_news", args: { state: abbr }, why: `every press article gathered for ${name}, English and Spanish, newest first; the brief, built ${built}, drew on ${pool.length}${spanish ? ` (${spanish} in Spanish)` : ""} and cites ${cited.length}` });
      if (cited.length) notes.push(`news_brief.cited lists ${Math.min(cited.length, MAX_CITED)}${cited.length > MAX_CITED ? ` of the ${cited.length}` : ""} articles the brief cites; they belong to their publishers and are not 287(g) Watch's reporting. Cite an article by its outlet and date when using it, and say that later developments may not be covered`);
    } else {
      notes.push("No news brief is on file for this state");
    }
    const next = defined(
      changes.length ? { tool: "list_roster_changes", args: { since, state: abbr }, why: `${changes.length} roster ${changes.length === 1 ? "change" : "changes"} in ${data.stateNames[abbr]} since ${since}` } : undefined,
      active.length ? { tool: "search_agencies", args: { state: abbr }, why: `${active.length} active agencies in ${data.stateNames[abbr]}` } : undefined,
      ...newsNext,
      ...iceNext,
      ...interstateNext,
    );
    return { data: summary, as_of, sources, notes, next, datasets };
  },
};

function safeHost(url: string): string | undefined {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

function nationalFigures(abbr: string, stateActive: number, data: Parameters<ToolDef<StateArgs, StateSummary>["run"]>[1]): StateSummary["national"] {
  const byState = new Map<string, number>();
  for (const a of data.active) byState.set(a.state, (byState.get(a.state) ?? 0) + 1);
  const primary = (rows: typeof data.active) => count(rows.flatMap((a) => (a.primary_model ? [a.primary_model] : [])));
  const nationalMix = primary(data.active);
  const stateRows = data.active.filter((a) => a.state === abbr);
  const stateMix = primary(stateRows);
  const meta = [...data.stateMeta.values()];
  const local = meta.reduce((n, m) => n + m.local_le_agencies, 0);
  return {
    active: data.active.length,
    share_of_active: ratio(stateActive, data.active.length),
    rank: stateActive > 0 ? 1 + [...byState.values()].filter((n) => n > stateActive).length : null,
    states_and_territories_with_agreements: byState.size,
    primary_model_share: Object.fromEntries(Object.keys(nationalMix).map((m) => [m, { state: ratio(stateMix[m] ?? 0, stateRows.length), national: ratio(nationalMix[m], data.active.length) }])),
    coverage_pct: local ? ratio(meta.reduce((n, m) => n + m.participating, 0), local) : undefined,
  };
}
