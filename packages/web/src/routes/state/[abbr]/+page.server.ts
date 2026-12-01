import { error } from "@sveltejs/kit";
import { NAVIGABLE_STATES } from "$lib/states";
import type { Agency, StateMeta } from "../../+page.server";
import { buildTimeline, type TimelinePoint } from "$lib/timeline";
import { MODEL_SLUG } from "$lib/colors";
import { getLocale } from "$lib/paraglide/runtime";
import type { ArrestStats, ArrestStatsFile, DataSpan, DetainerStats, DetainerStatsFile } from "$lib/ddpStats";
import type { CountyVotesFile, SheriffElectionsFile, StateElections } from "$lib/elections";
import { SHOW_ELECTIONS } from "$lib/features";
import { readStaticData } from "$lib/server/staticData";
import { interstates } from "$lib/server/interstates";
import type { StateShare } from "$lib/interstates/model";

export type TrendSeries = { jail: number[]; taskforce: number[]; wso: number[] };

// Only the fields the state page reads off each agency (#292).
export type StateAgencyRow = Pick<
  Agency,
  "slug" | "name" | "city" | "county" | "agency_type" | "models" | "signed_date" | "population" | "moa_url"
>;

export type StatePageData = {
  abbr: string;
  stateName: string;
  agencyCountRank: number;
  agencyCountRankTotal: number;
  // State-only, for the table, its filters and the counts. The map draws the
  // national layer from /data/map-points.json and dims dots outside the state
  // (focusSelected in NationalMap).
  agencies: StateAgencyRow[];
  stateMeta: StateMeta | null;
  snapshotDate: string | null;
  modelCounts: Record<string, number>;
  agencyTypeCounts: Record<string, number>;
  timeline: TimelinePoint[];
  nationalTimeline: TimelinePoint[];
  trendMonths: string[];
  trend: Record<string, TrendSeries>;
  news: StateNews | null;
  legislation: NewsLegislation | null;
  // Only while SHOW_ELECTIONS is on.
  elections: StateElections | null;
  detainerStats: StateDetainerStats | null;
  arrestStats: ArrestStats | null;
  detainerSpan: DataSpan;
  arrestSpan: DataSpan;
  // This state's interstate coverage (#399); null for a state with no interstate in the lower 48.
  interstates: StateShare | null;
};

// State counts come straight from the state field of the Deportation Data
// Project tables (see build-detainer-stats.ts / build-arrest-stats.ts), so they
// include records that name no agency. topAgencies lists only jails that
// data/jail_agency_crosswalk.yaml ties to a roster agency.
export type StateDetainerStats = DetainerStats & {
  topAgencies: Array<{ slug: string; name: string; total: number }>;
};

// The news program emits a short TL;DR plus the full statewide narrative, in
// both EN and ES. The page shows the TL;DR and expands the body behind a "read
// more" toggle. We resolve the active locale here so only that language's HTML
// ships to the client.
//
// `articles` is the program's discovered-article table (language-independent,
// stored raw under `internal`). We shape it for display here: keep only relevant
// rows, project to the columns the table shows, strip Google News' " - Publisher"
// suffix off the headline (publisher is its own column), move the link onto the
// title, and resolve each named agency against the state roster so real 287(g)
// agencies link to their page (legislatures, associations, etc. stay plain). The
// full raw table stays in the JSON's `internal` for debugging.
export type NewsAgencyRef = { name: string; slug: string | null };
export type NewsArticle = {
  title: string;
  url: string;
  publication: string;
  date: string;
  agencies: NewsAgencyRef[];
  counties: string;
};
// Statewide legislative posture toward 287(g): pro (a statute compels
// participation/cooperation), anti (a statute restricts/bars it), or none.
// Hand-maintained (not from the news program; see
// packages/pipeline/data/legislation_stance.yaml) — its own fetch below,
// independent of whether a state has a news summary at all. `active` is a
// placeholder for a currently-live/pending bill, not surfaced in the UI yet.
export type NewsLegislation = {
  stance: "pro" | "anti" | "none";
  active: boolean;
  description: string;
};
export type StateNews = {
  tldr_html: string;
  body_html: string;
  // `built_at` is the program's own last-built time (the real "generated" signal);
  // `generated_at` is our local pipeline write stamp, kept as a fallback.
  built_at: string;
  articles: NewsArticle[];
};

type RawArticle = Record<string, unknown>;
type NewsLangBlock = { tldr_html?: string; summary_html?: string };
type NewsFile = {
  generated_at?: string;
  built_at?: string;
  en?: NewsLangBlock;
  es?: NewsLangBlock;
  internal?: { relevant_articles?: RawArticle[] };
};

const str = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : String(v));

// "Headline - Idaho Capital Sun" → "Headline", but only when the trailing segment
// is exactly the publication, so headlines that legitimately contain " - " survive.
const cleanTitle = (title: string, publication: string): string => {
  const suffix = ` - ${publication}`;
  return publication && title.endsWith(suffix) ? title.slice(0, -suffix.length).trim() : title;
};

// Parse the program's date (RSS "Thu, 02 Apr 2026 …" or ISO "2025-10-15") to a
// sortable number; unparseable dates sort to the bottom.
const dateValue = (d: string): number => {
  const t = new Date(d).getTime();
  return isNaN(t) ? -Infinity : t;
};

const normName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Resolve a free-text agency name from the news data to a roster slug, or null.
// Tolerant of the program's looser naming ("Bingham County Sheriff" →
// "Bingham County Sheriff's Office") via word-boundary prefix matching either way,
// so only names that actually correspond to a 287(g) agency get linked.
const makeAgencyMatcher = (roster: Array<{ name: string; slug: string }>) => {
  const normed = roster.map((a) => ({ n: normName(a.name), slug: a.slug })).filter((a) => a.n);
  return (fragment: string): string | null => {
    const f = normName(fragment);
    if (!f) return null;
    for (const a of normed) {
      if (a.n === f || a.n.startsWith(f + " ") || f.startsWith(a.n + " ")) return a.slug;
    }
    return null;
  };
};

const shapeArticles = (
  rows: RawArticle[],
  roster: Array<{ name: string; slug: string }>,
): NewsArticle[] => {
  const matchAgency = makeAgencyMatcher(roster);
  return rows
    .filter((r) => str(r.Relevant).toLowerCase() === "yes")
    .map((r) => {
      const publication = str(r.Publication);
      return {
        title: cleanTitle(str(r.Title), publication),
        url: str(r.Link),
        publication,
        date: str(r.Date),
        agencies: str(r.Agencies)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .map((name) => ({ name, slug: matchAgency(name) })),
        counties: str(r.Counties),
      };
    })
    .sort((a, b) => dateValue(b.date) - dateValue(a.date)); // newest first
};

const pickNews = (
  raw: NewsFile | null,
  roster: Array<{ name: string; slug: string }>,
): StateNews | null => {
  if (!raw) return null;
  const block = raw[getLocale() as "en" | "es"] ?? raw.en;
  if (!block?.tldr_html && !block?.summary_html) return null;
  return {
    tldr_html: block.tldr_html ?? "",
    body_html: block.summary_html ?? "",
    built_at: raw.built_at ?? raw.generated_at ?? "",
    articles: shapeArticles(raw.internal?.relevant_articles ?? [], roster),
  };
};

export const load = async ({ params }): Promise<StatePageData> => {
  const abbr = params.abbr.toUpperCase();
  const stateName = NAVIGABLE_STATES[abbr];
  if (!stateName) throw error(404, `No state page for: ${abbr}`);

  const [allAgencies, stateMetaArr, terminatedRaw, pendingRaw, newsRaw, legislationByState, countyVotes, sheriffElections, detainerFile, arrestFile, interstateData] = await Promise.all([
    readStaticData<Agency[]>("agency_index.json"),
    readStaticData<StateMeta[]>("state_meta.json").then((v) => v ?? []),
    readStaticData<Agency[]>("terminated_agencies.json").then((v) => v ?? []),
    // Pending agencies (absent 1–2 snapshots) feed the trend/timeline only, so their
    // history replays; they are not treated as departures. #245
    readStaticData<Agency[]>("pending_agencies.json").then((v) => v ?? []),
    readStaticData<NewsFile>(`news/${abbr}.json`),
    readStaticData<Record<string, NewsLegislation>>("legislation_stance.json").then((v) => v ?? {}),
    SHOW_ELECTIONS ? readStaticData<CountyVotesFile>("county_votes_2024.json") : null,
    SHOW_ELECTIONS ? readStaticData<SheriffElectionsFile>("sheriff_elections_2026.json") : null,
    readStaticData<DetainerStatsFile>("detainer_stats.json"),
    readStaticData<ArrestStatsFile>("arrest_stats.json"),
    interstates(),
  ]);
  if (!allAgencies) throw error(503, "Data unavailable");
  if (SHOW_ELECTIONS && (!countyVotes || !sheriffElections)) throw error(503, "Election data unavailable");
  // No agency-count gate: non-participating states get a page too (an empty-state
  // plus their news summary). Only abbrs outside NAVIGABLE_STATES 404 (above).
  const agencies = allAgencies.filter((a) => a.state === abbr);

  // copy-static-data fails the build without these files, so a missing one should
  // surface, not render a state with silently no counts.
  if (!detainerFile || !arrestFile) throw error(503, "ICE data unavailable");

  const stateDetainers = detainerFile.states[abbr];
  let detainerStats: StateDetainerStats | null = null;
  if (stateDetainers) {
    const nameBySlug = new Map([...agencies, ...terminatedRaw.filter((a) => a.state === abbr)].map((a) => [a.slug, a.name]));
    const topAgencies = [...nameBySlug]
      .filter(([slug]) => detainerFile.agencies[slug])
      .map(([slug, name]) => ({ slug, name, total: detainerFile.agencies[slug].total }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 10);
    detainerStats = { ...stateDetainers, topAgencies };
  }
  const arrestStats: ArrestStats | null = arrestFile.states[abbr] ?? null;

  const stateMeta = stateMetaArr.find((s) => s.state === abbr) ?? null;

  const snapshotDate = allAgencies
    .map((a) => (a as any).snapshot_date as string | undefined)
    .filter(Boolean)
    .sort()
    .at(-1) ?? null;

  const modelCounts: Record<string, number> = {};
  for (const a of agencies) {
    for (const m of a.models) {
      modelCounts[m] = (modelCounts[m] ?? 0) + 1;
    }
  }

  const agencyTypeCounts: Record<string, number> = {};
  for (const a of agencies) {
    if (a.agency_type) {
      agencyTypeCounts[a.agency_type] = (agencyTypeCounts[a.agency_type] ?? 0) + 1;
    }
  }

  // This state's rank by agency count among all navigable states — same
  // sort (agencyCount desc, then name) /states uses for its own rank
  // numbers, computed here from the same national roster already fetched
  // above (no extra request), so the number matches what /states shows.
  const agencyCountByState = new Map<string, number>();
  for (const a of allAgencies) {
    agencyCountByState.set(a.state, (agencyCountByState.get(a.state) ?? 0) + 1);
  }
  const rankedStateAbbrs = Object.keys(NAVIGABLE_STATES).sort(
    (a, b) =>
      (agencyCountByState.get(b) ?? 0) - (agencyCountByState.get(a) ?? 0) ||
      NAVIGABLE_STATES[a].localeCompare(NAVIGABLE_STATES[b]),
  );
  const agencyCountRank = rankedStateAbbrs.indexOf(abbr) + 1;
  const agencyCountRankTotal = rankedStateAbbrs.length;

  // ── Trend computation ────────────────────────────────────────────────────────
  const TREND_START = "2024-12";
  const stateForTrend = [
    ...agencies,
    ...terminatedRaw.filter((a) => a.state === abbr),
    ...pendingRaw.filter((a) => a.state === abbr),
  ];
  let lastMonth = TREND_START;
  for (const a of stateForTrend)
    for (const h of a.history ?? [])
      if (h.date.slice(0, 7) > lastMonth) lastMonth = h.date.slice(0, 7);
  const trendMonths: string[] = [];
  for (let ym = TREND_START; ym <= lastMonth; ) {
    trendMonths.push(ym);
    const y = Number(ym.slice(0, 4));
    const mo = Number(ym.slice(5, 7));
    ym = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
  }

  const sampleMonthly = (group: Agency[]): TrendSeries => {
    const out: TrendSeries = { jail: [], taskforce: [], wso: [] };
    const seen = new Set<string>();
    const carriers = group.filter((a) => {
      const k = `${a.state}\x00${a.name.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim()}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const pts = buildTimeline(carriers);
    if (pts.length) {
      let i = -1;
      for (const ym of trendMonths) {
        while (i + 1 < pts.length && pts[i + 1].date.slice(0, 7) <= ym) i++;
        out.jail.push(i >= 0 ? pts[i].jail : 0);
        out.taskforce.push(i >= 0 ? pts[i].taskforce : 0);
        out.wso.push(i >= 0 ? pts[i].wso : 0);
      }
      return out;
    }
    const firstYm = group
      .flatMap((a) => (a.history ?? []).map((h) => h.date.slice(0, 7)))
      .sort()[0];
    const startYm = firstYm && firstYm > TREND_START ? firstYm : TREND_START;
    const counts = { jail: 0, taskforce: 0, wso: 0 };
    for (const a of group) {
      if (a.terminated_date) continue;
      for (const m of a.models) {
        const k = MODEL_SLUG[m] as keyof TrendSeries | undefined;
        if (k) counts[k]++;
      }
    }
    for (const ym of trendMonths) {
      const on = firstYm !== undefined && ym >= startYm;
      out.jail.push(on ? counts.jail : 0);
      out.taskforce.push(on ? counts.taskforce : 0);
      out.wso.push(on ? counts.wso : 0);
    }
    return out;
  };

  let elections: StateElections | null = null;
  if (countyVotes && sheriffElections) {
    let inTrump = 0;
    let inHarris = 0;
    let withResult = 0;
    for (const a of agencies) {
      const vote = a.county_fips ? countyVotes.counties[a.county_fips] : undefined;
      if (!vote) continue;
      withResult++;
      if (vote.trump > vote.harris) inTrump++;
      else if (vote.harris > vote.trump) inHarris++;
    }
    // The county's race where the agency has a county; a sheriff's office without one keeps its own.
    const races: StateElections["races"] = {};
    for (const a of agencies) {
      const e = (a.county_fips && sheriffElections.counties[a.county_fips]?.election) || sheriffElections.agencies[a.slug];
      if (e && (e.status === "on_ballot" || e.status === "special" || e.status === "decided")) races[a.slug] = { status: e.status, date: e.date };
    }
    if (withResult > 0 || Object.keys(races).length > 0) {
      elections = {
        agenciesInTrumpCounties: inTrump,
        agenciesInHarrisCounties: inHarris,
        agenciesWithResult: withResult,
        agencyCount: agencies.length,
        races,
        voteSource: countyVotes.source,
        sheriffSource: sheriffElections.source,
      };
    }
  }

  // Pass the state roster so the news table can link named agencies to their pages.
  const news = pickNews(newsRaw, agencies.map((a) => ({ name: a.name, slug: a.slug })));

  return {
    abbr, stateName, agencyCountRank, agencyCountRankTotal, stateMeta, snapshotDate, modelCounts, agencyTypeCounts,
    agencies: agencies.map((a) => ({
      slug: a.slug,
      name: a.name,
      city: a.city,
      county: a.county,
      agency_type: a.agency_type,
      models: a.models,
      signed_date: a.signed_date,
      population: a.population,
      moa_url: a.moa_url,
    })),
    timeline: buildTimeline([
      ...agencies,
      ...terminatedRaw.filter((a) => a.state === abbr),
      ...pendingRaw.filter((a) => a.state === abbr),
    ]),
    nationalTimeline: buildTimeline([...allAgencies, ...terminatedRaw, ...pendingRaw]),
    trendMonths,
    trend: { "": sampleMonthly(stateForTrend) },
    news,
    legislation: legislationByState[abbr] ?? null,
    elections,
    detainerStats,
    arrestStats,
    detainerSpan: { first_date: detainerFile.first_date, last_date: detainerFile.last_date },
    arrestSpan: { first_date: arrestFile.first_date, last_date: arrestFile.last_date },
    interstates: interstateData?.states[abbr] ?? null,
  };
};
