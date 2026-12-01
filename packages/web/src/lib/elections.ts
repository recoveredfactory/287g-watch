// Shapes of county_votes_2024.json and sheriff_elections_2026.json, built by packages/pipeline/lib/elections.ts.
export type CountyVote = { state: string; trump: number; harris: number; total: number };

export type CountyVotesFile = {
  source: { publisher: string; title: string; url: string; license: string; version: string };
  counties: Record<string, CountyVote>;
};

// `archived`: the Wayback Machine copy of the document, where one has been taken.
export type Citation = { title: string; url: string; retrieved: string; archived?: string };

export type SheriffElection = {
  // `decided`: settled before Election Day (Nevada), by a primary majority or because one candidate qualified (`how`).
  status: "on_ballot" | "special" | "decided" | "none" | "not_elected";
  date: string | null;
  // Unopposed candidates are declared elected and left off the ballot (Arkansas).
  unopposed_off_ballot: boolean;
  how?: "majority" | "sole";
  // The runoff date, where Election Day produced no majority (Arkansas).
  runoff?: string;
};

export type Party = "R" | "D" | "LIB" | "GRN" | "CON" | "IND" | "UNA" | "NP" | "OTH";
// `nominee`: a party's nominee from primary results, on file because the county has not published its ballot.
// `advanced`: one of the two in a runoff after an Election Day with no majority.
// `signed_moa`: the candidate signed the county sheriff's office's 287(g) agreement.
export type Candidate = {
  name: string;
  party: Party | null;
  status: "candidate" | "unopposed" | "nominee" | "winner" | "defeated" | "advanced";
  signed_moa: boolean;
};
// `partial`: nominees from primary results rather than the county's ballot, so names may be missing.
export type CountyCandidates = { contest_date: string; candidates: Candidate[]; partial: boolean; source: Citation };
// The county's sheriff's office, where it is on the roster.
export type SheriffOffice = { slug: string; name: string; website: string | null };
export type CountyElection = { election: SheriffElection; candidates: CountyCandidates | null; office: SheriffOffice | null };

export type ElectionsCoverage = {
  counties_with_race: number;
  counties_with_list: number;
  candidates: number;
  latest_retrieved: string | null;
};

export type SheriffElectionsFile = {
  source: { publisher: string; author: string; title: string; url: string; published: string; updated: string; retrieved: string };
  election_day: string;
  // Each state's own authority for its rule, where one has been read.
  sources: Record<string, Citation>;
  // Where a voter in each state looks up their ballot or polling place.
  voter_info: Record<string, Citation>;
  // How many of the counties with a race this year have an official candidate list on file.
  coverage: ElectionsCoverage;
  // Sheriff's offices on the roster, by slug.
  agencies: Record<string, SheriffElection>;
  // The sheriff's race in every county an agency sits in, by FIPS.
  counties: Record<string, CountyElection>;
};

// An election day is over once polls have closed everywhere in the US. UTC−10 (Hawaii) is the last
// zone to vote, so "past" flips the morning after, not at 7 pm Eastern on election night.
export const electionDayHasPassed = (date: string): boolean =>
  date < new Date(Date.now() - 10 * 60 * 60 * 1000).toISOString().slice(0, 10);

// The sheriff's race an agency page shows: the office's own when the agency is the sheriff's
// office, otherwise the county's, which the agency's residents vote in too.
export type SheriffRace = {
  election: SheriffElection & { past: boolean; runoff_past: boolean };
  candidates: CountyCandidates | null;
  ownOffice: boolean;
  office: SheriffOffice | null;
};

// What the agency page gets: its county's result, the sheriff's race, and where each came from.
export type AgencyElections = {
  countyVote: CountyVote | null;
  race: SheriffRace | null;
  voteSource: CountyVotesFile["source"];
  sheriffSource: SheriffElectionsFile["source"];
  stateSource: Citation | null;
  voterInfo: Citation | null;
};

// What the state page gets: how its agencies' counties voted, and its sheriff elections this year.
export type StateElections = {
  agenciesInTrumpCounties: number;
  agenciesInHarrisCounties: number;
  agenciesWithResult: number;
  // Agencies on the state's list, the base for the share in a county with a 2026 sheriff race.
  agencyCount: number;
  // Every agency on the state's list whose county elects its sheriff in 2026, by slug: the
  // sheriff's office itself and the city departments in that county alike.
  races: Record<string, { status: "on_ballot" | "special" | "decided"; date: string | null }>;
  voteSource: CountyVotesFile["source"];
  sheriffSource: SheriffElectionsFile["source"];
};
