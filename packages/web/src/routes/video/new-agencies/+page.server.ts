// ── /video/new-agencies — the Reel about the latest signings (#351) ──────────
// The window is fixed, so every post means the same thing however long ICE
// went between updates: agencies on the list by ICE's latest update (the
// "release") that signed in the seven days through it. Two older tiers give
// the map its depth: the twelve weeks before that week, then everything else.
// Every state with two or more of the week's agencies gets a zoom; the states
// with one share a single national screen.
// ?release=YYYY-MM-DD replays an earlier update (it must be one of ICE's).
import { error } from "@sveltejs/kit";
import { readStaticData } from "$lib/server/staticData";
import { buildHomeData } from "$lib/server/homeData";
import { getReelGeometry, isLower48 } from "$lib/server/reelMap";
import { buildTimelineModel, activeCountAt, signedIdx, TIMELINE_START_IDX } from "$lib/timelineCursor";
import { electionDayHasPassed, type SheriffElectionsFile } from "$lib/elections";
import type { Agency } from "$lib/homeData.types";

const MAP_W = 960;
const MAP_H = 600;
const ROWS = 7; // list rows per state, the "earlier" divider included
const EARLIER_ROWS = 4; // at most, from the twelve weeks before
const MARKS = 3; // map labels per stop, biggest first
const WEEK = 7;
const QUARTER = 91; // thirteen weeks, the week included
const TERRITORIES = new Set(["GU", "MP", "PR", "VI", "AS"]);

// One real-world agency can carry several rows (one per model agreement); this
// is the identity the trend replay uses (homeData.ts).
const keyOf = (a: Agency) =>
  `${a.state}\x00${a.name.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim()}`;

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

// Dot radius in map units at the national zoom, area by sworn officers like
// the site's maps (sqrt, capped near p99). No count draws the smallest dot.
const radius = (officers: number | null, recent: boolean) => {
  const s = Math.sqrt(Math.min(officers ?? 0, 1000));
  return Math.round((recent ? 7 + 0.42 * s : 2.4 + 0.32 * s) * 10) / 10;
};

export type ReelAgency = { name: string; slug: string; signed: string | null; officers: number | null };
export type ReelRow =
  | { kind: "recent" | "earlier"; agency: ReelAgency }
  | { kind: "more"; count: number }
  | { kind: "divider"; count: number };
export type ReelMark = { name: string; x: number; y: number; r: number };
export type ReelStateView = { abbr: string; count: number; rows: ReelRow[]; marks: ReelMark[] };
export type ReelSingles = {
  count: number;
  rows: { abbr: string; agency: ReelAgency }[];
  more: number;
  states: string[];
  marks: ReelMark[]; // the biggest few on the map; the page labels what fits
  box: [number, number, number, number] | null; // around all their states
};

export const load = async ({ fetch, url }) => {
  const [rows, home, elections] = await Promise.all([
    readStaticData<Agency[]>("agency_index.json"),
    buildHomeData(),
    readStaticData<SheriffElectionsFile>("sheriff_elections_2026.json"),
  ]);
  if (!rows) throw error(500, "agency_index.json unavailable");

  // ICE's updates are the days the tracker first saw agencies on the list.
  const updates = [...new Set(rows.map((a) => a.first_seen_date).filter((d): d is string => !!d))].sort();
  const latest = updates.at(-1);
  if (!latest) throw error(500, "no first_seen_date in agency_index.json");
  const release = url.searchParams.get("release") ?? latest;
  if (!updates.includes(release)) throw error(400, "release must be the date of one of ICE's updates");

  const weekStart = addDays(release, 1 - WEEK);
  const quarterStart = addDays(release, 1 - QUARTER);

  // Agencies that share an ORI all inherit its FBI row, which is the sheriff's:
  // Parker County's four constable precincts each show 117 officers. When an
  // ORI is shared, only the sheriff's office keeps the count.
  const namesByOri = new Map<string, Set<string>>();
  for (const a of rows) if (a.ori) namesByOri.set(a.ori, (namesByOri.get(a.ori) ?? new Set()).add(keyOf(a)));
  const officersOf = (a: Agency) => {
    const n = a.lee?.officer_ct ?? null;
    if (n == null || !a.ori || namesByOri.get(a.ori)!.size === 1) return n;
    return /sheriff/i.test(a.name) ? n : null;
  };

  const groups = new Map<string, Agency[]>();
  for (const a of rows) {
    if (!a.first_seen_date || a.first_seen_date > release) continue;
    const k = keyOf(a);
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }

  const geo = await getReelGeometry(fetch, MAP_W, MAP_H);
  type Entry = ReelAgency & { state: string; county: string | null; tier: "recent" | "earlier" | "older"; xy: [number, number] | null };
  const entries: Entry[] = [...groups.values()].map((g) => {
    const signed = g.map((r) => r.signed_date).filter((d): d is string => !!d).sort()[0] ?? null;
    const officers = g.map(officersOf).reduce<number | null>((m, n) => (n == null ? m : Math.max(m ?? 0, n)), null);
    const at = g.find((r) => r.lat != null && r.lng != null);
    return {
      name: g[0].name,
      slug: g[0].slug,
      state: g[0].state,
      county: g[0].county ?? null,
      signed,
      officers,
      tier: signed && signed >= weekStart ? "recent" : signed && signed >= quarterStart ? "earlier" : "older",
      xy: at && isLower48(at.state) ? geo.project(at.lng!, at.lat!) : null,
    };
  });

  // Biggest first; no officer count sorts last.
  const bySize = (x: ReelAgency, y: ReelAgency) => (y.officers ?? -1) - (x.officers ?? -1) || x.name.localeCompare(y.name);
  const strip = ({ name, slug, signed, officers }: Entry): ReelAgency => ({ name, slug, signed, officers });
  const recent = entries.filter((e) => e.tier === "recent");

  // Background tiers draw largest first so small dots stay visible on top. The
  // new dots pop in signing order, and within a day the biggest lands last.
  const flat = (tier: Entry["tier"]) =>
    entries
      .filter((e) => e.tier === tier && e.xy)
      .map((e) => [...e.xy!, radius(e.officers, false)])
      .sort((a, b) => b[2] - a[2])
      .flat();
  const popOrder = recent
    .filter((e) => e.xy)
    .sort((a, b) => (a.signed ?? "").localeCompare(b.signed ?? "") || (a.officers ?? -1) - (b.officers ?? -1));
  const markOf = (e: Entry): ReelMark => ({ name: e.name, x: e.xy![0], y: e.xy![1], r: radius(e.officers, true) });

  const byState = new Map<string, Entry[]>();
  for (const e of recent) byState.set(e.state, [...(byState.get(e.state) ?? []), e]);
  const earlierIn = (abbr: string) => entries.filter((e) => e.state === abbr && e.tier === "earlier").sort(bySize);
  const ranked = [...byState.entries()]
    .map(([abbr, list]) => ({ abbr, list: list.sort(bySize), earlier: earlierIn(abbr) }))
    .sort((a, b) => b.list.length - a.list.length || b.earlier.length - a.earlier.length || a.abbr.localeCompare(b.abbr));

  // Each state's list: this week's agencies in bold, then, if there's room for
  // a divider and at least one name, the biggest from the twelve weeks before.
  const rowsFor = ({ list, earlier }: (typeof ranked)[number]): ReelRow[] => {
    if (list.length > ROWS)
      return [...list.slice(0, ROWS - 1).map((e) => ({ kind: "recent" as const, agency: strip(e) })), { kind: "more", count: list.length - ROWS + 1 }];
    const out: ReelRow[] = list.map((e) => ({ kind: "recent", agency: strip(e) }));
    const left = ROWS - list.length;
    if (left >= 2 && earlier.length) {
      out.push({ kind: "divider", count: earlier.length });
      out.push(...earlier.slice(0, Math.min(EARLIER_ROWS, left - 1)).map((e) => ({ kind: "earlier" as const, agency: strip(e) })));
    }
    return out;
  };
  // A lone +1 state gets a zoom of its own rather than a one-row screen. Off
  // the map, a state can only be a single or a mention in the close.
  const onePool = ranked.filter((s) => s.list.length === 1);
  const zoomed = ranked.filter((s) => isLower48(s.abbr) && (s.list.length > 1 || onePool.length === 1));
  const ones = onePool.length > 1 ? onePool : [];
  const shown: ReelStateView[] = zoomed.map((s) => ({
    abbr: s.abbr,
    count: s.list.length,
    rows: rowsFor(s),
    marks: s.list.filter((e) => e.xy).slice(0, MARKS).map(markOf),
  }));
  const oneRows = ones.map((s) => ({ abbr: s.abbr, agency: strip(s.list[0]) })).sort((x, y) => bySize(x.agency, y.agency));
  const oneStates = ones.map((s) => s.abbr).filter(isLower48);
  const stateBoxes = new Map(geo.states.map((s) => [s.abbr, s.box]));
  const singles: ReelSingles | null = ones.length
    ? {
        count: ones.length,
        rows: oneRows.length > ROWS ? oneRows.slice(0, ROWS - 1) : oneRows,
        more: oneRows.length > ROWS ? oneRows.length - ROWS + 1 : 0,
        states: oneStates,
        marks: ones.flatMap((s) => s.list).filter((e) => e.xy).sort(bySize).slice(0, MARKS).map(markOf),
        box: oneStates.length
          ? oneStates
              .map((a) => stateBoxes.get(a)!)
              .reduce(([a, b, c, d], [e, f, g, h]) => [Math.min(a, e), Math.min(b, f), Math.max(c, g), Math.max(d, h)])
          : null,
      }
    : null;

  // The fifth value marks a +1 state's agency: on the +1 screen they're the
  // only red left at full strength.
  const recentDots = popOrder.map((e, i) => [
    ...e.xy!,
    radius(e.officers, true),
    popOrder.length > 1 ? Math.round((i / (popOrder.length - 1)) * 1000) / 1000 : 0,
    ones.some((s) => s.abbr === e.state) ? 1 : 0,
  ]);

  // The headline total is the homepage's; a replayed release counts by signing
  // date, which is what the homepage's timeline does too.
  // For the caption: the week's biggest few, and its sheriff's offices whose
  // race is on the general-election ballot still to come.
  const electionDay = elections?.election_day ?? null;
  const onBallot =
    elections && electionDay && !electionDayHasPassed(electionDay)
      ? recent
          .filter((e) => elections.agencies[e.slug]?.status === "on_ballot" && elections.agencies[e.slug]?.date === electionDay)
          .sort(bySize)
          .map((e) => ({ county: e.county ?? e.name, state: e.state }))
      : [];

  const refDate = home.snapshotDate ? new Date(home.snapshotDate) : new Date();
  const timeline = buildTimelineModel(home.agencies, home.terminatedAgencies, refDate);

  return {
    release,
    // For the ?preview picker, newest first.
    updates: updates.slice(-20).reverse(),
    weekStart,
    quarterStart,
    earlierEnd: addDays(weekStart, -1),
    newCount: recent.length,
    earlierCount: entries.filter((e) => e.tier === "earlier").length,
    olderCount: entries.filter((e) => e.tier === "older").length,
    shown,
    singles,
    others: ranked.filter((s) => !zoomed.includes(s) && !ones.includes(s)).map(({ abbr, list }) => ({ abbr, count: list.length })),
    total: activeCountAt(timeline, release === latest ? timeline.maxIdx : signedIdx(release)),
    stateCount: new Set(entries.map((e) => e.state).filter((s) => !TERRITORIES.has(s))).size,
    caption: {
      among: [...recent].sort(bySize).slice(0, 3).map(({ name, state }) => ({ name, state })),
      onBallot,
      electionDay: onBallot.length ? electionDay : null,
      // The site's December 2024 baseline (the timeline's first frame).
      baseline: activeCountAt(timeline, TIMELINE_START_IDX),
    },
    snapshotDate: home.snapshotDate,
    map: {
      w: geo.w,
      h: geo.h,
      states: geo.states.map(({ abbr, d }) => ({ abbr, d })),
      boxes: Object.fromEntries(geo.states.map((s) => [s.abbr, s.box])),
      olderDots: flat("older"),
      earlierDots: flat("earlier"),
      recentDots,
    },
  };
};
