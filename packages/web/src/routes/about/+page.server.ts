import { error } from "@sveltejs/kit";
import type { ElectionsCoverage, SheriffElectionsFile } from "$lib/elections";
import { SHOW_ELECTIONS } from "$lib/features";
import { buildHomeData } from "$lib/server/homeData";
import { readStaticData } from "$lib/server/staticData";
import { activeCountAt, buildTimelineModel } from "$lib/timelineCursor";

export type AgencyCounts = { asOf: string; agencies: number; agreements: number; counted: number };

// The methodology section says how many counties with a sheriff race have an official candidate list on file,
// and how ICE's agreement total becomes our agency count (the homepage's own number, #364).
export const load = async (): Promise<{ electionsCoverage: ElectionsCoverage | null; counts: AgencyCounts }> => {
  const [home, sheriffs] = await Promise.all([
    buildHomeData(),
    SHOW_ELECTIONS ? readStaticData<SheriffElectionsFile>("sheriff_elections_2026.json") : null,
  ]);
  if (SHOW_ELECTIONS && !sheriffs) throw error(503, "Election data unavailable");
  if (!home.snapshotDate || !home.agencies.length) throw error(503, "Agency data unavailable");
  const timeline = buildTimelineModel(home.agencies, home.terminatedAgencies);
  return {
    electionsCoverage: sheriffs?.coverage ?? null,
    counts: {
      asOf: home.snapshotDate,
      agencies: home.agencies.length,
      agreements: home.agencies.reduce((n, a) => n + a.models.length, 0),
      counted: activeCountAt(timeline, timeline.maxIdx),
    },
  };
};
