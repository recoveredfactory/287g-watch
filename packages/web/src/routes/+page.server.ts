import { buildHomeData } from "$lib/server/homeData";
import { buildTimelineModel, type TimelineModel } from "$lib/timelineCursor";
import type { HomeAgency, PageData } from "$lib/homeData.types";

// `officers` is the FBI LEE sworn-officer count for the agency.
export type RecentAgency = {
  slug: string;
  name: string;
  signedDate: string;
  models: string[];
  officers: number | null;
};
// `recent` is every agency that signed in the window, so a row's count is
// always the length of the list it expands to.
export type TopState = { abbr: string; agencyCount: number; modelCounts: Record<string, number>; recent: RecentAgency[] };

// The homepage gets what it renders, not every agency (#308): the timeline
// model behind the map's count overlay, per-state counts and the leaderboard.
// The map loads its dots from /data/map-points.json and
// /data/terminated-points.json. /video/national shares buildHomeData and keeps
// the full lists.
export type HomePageData = Omit<PageData, "agencies" | "terminatedAgencies"> & {
  timeline: TimelineModel;
  stateCounts: Record<string, number>;
  topStates: TopState[];
};

// Top states by NEW agreements in the trailing 30 days — a rolling momentum
// leaderboard, not the all-time cumulative count (that full ranking lives on
// /states).
const topStatesBySigningsInLast30Days = (agencies: HomeAgency[]): TopState[] => {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 30);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const signedByState = new Map<string, HomeAgency[]>();
  for (const a of agencies) {
    if (!a.signed_date || a.signed_date < cutoffStr) continue;
    signedByState.set(a.state, [...(signedByState.get(a.state) ?? []), a]);
  }
  return [...signedByState.entries()]
    .map(([abbr, signed]) => {
      const modelCounts: Record<string, number> = {};
      for (const a of signed) for (const m of a.models) modelCounts[m] = (modelCounts[m] ?? 0) + 1;
      // Newest first, then the largest department; the window holds only a
      // handful of distinct dates, so size decides most of the order. No size
      // sorts last.
      const size = (a: HomeAgency) => a.lee?.officer_ct ?? -1;
      const recent = [...signed]
        .sort((a, b) => b.signed_date!.localeCompare(a.signed_date!) || size(b) - size(a) || a.name.localeCompare(b.name))
        .map((a) => ({
          slug: a.slug,
          name: a.name,
          signedDate: a.signed_date!,
          models: a.models,
          officers: a.lee?.officer_ct ?? null,
        }));
      return { abbr, agencyCount: signed.length, modelCounts, recent };
    })
    // Every state with a signing in the window; the page shows the top five and
    // unfurls the rest on request (#349).
    .sort((a, b) => b.agencyCount - a.agencyCount || a.abbr.localeCompare(b.abbr));
};

export const load = async (): Promise<HomePageData> => {
  const { agencies, terminatedAgencies, ...home } = await buildHomeData();
  const stateCounts: Record<string, number> = {};
  for (const a of agencies) if (a.state) stateCounts[a.state] = (stateCounts[a.state] ?? 0) + 1;
  return {
    ...home,
    timeline: buildTimelineModel(agencies, terminatedAgencies),
    stateCounts,
    topStates: topStatesBySigningsInLast30Days(agencies),
  };
};

// Re-export the shapes for back-compat: several other route modules still
// import these types from here rather than $lib/homeData.types directly.
// New code should import from $lib/homeData.types directly.
export type {
  HistoryEvent,
  LeeData,
  AgreementMetadata,
  Agreement,
  AgreementCoverage,
  AgencyNote,
  Agency,
  StateMeta,
  HomeAgency,
  TrendSeries,
  PageData,
} from "$lib/homeData.types";
