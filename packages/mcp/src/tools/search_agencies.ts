import { clampLimit, page, ToolError } from "../envelope.ts";
import { closePlaces, findPlaces, isCounty, namesAgency, placeKey, PLACES_SOURCE, splitState, type PlaceHit } from "../places.ts";
import { countyName, countyState, directionState, findRegion, REGIONS, related } from "../regions.ts";
import { fold } from "../sanitize.ts";
import { agencyPage, rosterSource, siteSource, stateSource, type AgencyRecord, type CurrentSheriff, type CurrentSheriffs, type SheriffElections, type ToolDef } from "../types.ts";
import { agencyNext, countyNext, defined, recentChangesNext, stateNext, type Next } from "./next.ts";

export type SearchArgs = {
  q?: string;
  state?: string;
  county_fips?: string;
  model?: string;
  agency_type?: string;
  status?: "active" | "terminated" | "pending" | "all";
  limit?: number;
  cursor?: string;
};

export type SearchRow = {
  slug: string;
  name: string;
  state: string;
  county?: string;
  agency_type?: string;
  primary_model?: string;
  models: string[];
  signed_date?: string;
  terminated_date?: string;
  status: AgencyRecord["status"];
  page: string;
  // Present only where 287(g) Watch replaced ICE's type or county.
  roster_corrections?: AgencyRecord["roster_corrections"];
  // Present only on rows returned because the agency is in the county of a
  // place q names, not because its own name or county matched: "Henderson city, NV".
  in_county_of?: string;
  // Present only on rows found by a person's name printed in the agency's agreement (#438).
  named_in_agreement?: { name: string; role: string };
  // Present only on rows found by the name of a 2026 sheriff candidate for this office (#443).
  sheriff_candidate?: { name: string; result: string; signed_agreement: boolean; election_date?: string };
  // Present only on rows found by the name of the sheriff a directory lists for the county (#446), always with as of
  // when and from what list, and a reminder to confirm it (#466).
  listed_sheriff?: ListedSheriff;
};

// One place spread over more counties than this is not expanded.
const MAX_PLACE_COUNTIES = 6;

export const MODEL_ALIASES: Record<string, string> = {
  jem: "Jail Enforcement Model",
  jail: "Jail Enforcement Model",
  "jail enforcement model": "Jail Enforcement Model",
  tfm: "Task Force Model",
  "task force": "Task Force Model",
  "task force model": "Task Force Model",
  wso: "Warrant Service Officer",
  "warrant service officer": "Warrant Service Officer",
};

// Upstream spells "Municipality" three ways; match on the first three letters.
const typeKey = (t: string) => fold(t).slice(0, 3);

// The names an agreement prints, with the role each holds: on the record and on each agreement.
const NAME_ROLES = [
  ["lea_signer_name", "lea_signer_name", "signed the agreement for the agency"],
  ["moa_poc_name", "moa_poc_name", "the agency's point of contact in the agreement"],
  ["moa_addendum_signer", "addendum_signer", "signed an addendum for the agency"],
  ["ice_signer_name", "ice_signer_name", "signed the agreement for ICE"],
] as const;

// Agencies whose agreement names a person with every word of q, as whole words.
function namedIn(pool: AgencyRecord[], q: string): { a: AgencyRecord; name: string; role: string }[] {
  const words = q.split(" ").filter((w) => w.length > 1);
  if (words.length < 2) return [];
  const out: { a: AgencyRecord; name: string; role: string }[] = [];
  for (const a of pool) {
    for (const [onRecord, onAgreement, role] of NAME_ROLES) {
      const names = [a[onRecord], ...(a.agreements ?? []).map((x) => x[onAgreement])].filter((n): n is string => !!n);
      const name = names.find((n) => words.every((w) => ` ${placeKey(n)} `.includes(` ${w} `)));
      if (name) {
        out.push({ a, name, role });
        break;
      }
    }
  }
  return out.sort((x, y) => x.a.state.localeCompare(y.a.state) || x.a.name.localeCompare(y.a.name));
}

const RESULT: Record<string, string> = { winner: "won the 2026 sheriff election", defeated: "lost the 2026 sheriff election", unopposed: "ran unopposed in 2026", candidate: "on the 2026 ballot" };

// 2026 sheriff candidates with every word of q in their name, whole words, with their office.
// A county whose sheriff's office is not on the roster has office: null; the candidate is still an answer.
function candidatesNamed(races: SheriffElections | null, q: string) {
  const words = q.split(" ").filter((w) => w.length > 1);
  if (!races || words.length < 2) return [];
  return Object.entries(races.counties).flatMap(([fips, c]) =>
    (c.candidates?.candidates ?? [])
      .filter((x) => words.every((w) => ` ${placeKey(x.name)} `.includes(` ${w} `)))
      .map((x) => ({
        fips,
        slug: c.office?.slug ?? null,
        office: c.office?.name ?? `the ${countyName(fips)} sheriff's office, ${countyState(fips) ?? ""}`.replace(/, $/, ""),
        name: x.name,
        result: RESULT[x.status] ?? x.status,
        signed_agreement: x.signed_moa,
        election_date: c.candidates!.contest_date ?? c.election.date ?? undefined,
        source: c.candidates!.source,
      })),
  );
}

// Sitting sheriffs with every word of q in their name, whole words.
function sheriffsNamed(directory: CurrentSheriffs | null, q: string): CurrentSheriff[] {
  const words = q.split(" ").filter((w) => w.length > 1);
  if (!directory || words.length < 2) return [];
  return directory.sheriffs.filter((s) => words.every((w) => ` ${placeKey(s.name)} `.includes(` ${w} `)));
}

// "Thomas Summers, Jr." → "summers": enough to tell two people apart, not "Sharp" from "Sharpe".
// Who keeps a state's list of sheriffs, for "per the …" in notes; older files lack it.
export const listedBy = (directory: CurrentSheriffs, state: string) => directory.states[state]?.publisher ?? "state sheriffs' association";

// A sheriff's name from a directory never travels without the date it was read, the list it came from and a reminder
// to confirm it: directories lag resignations, deaths, appointments and interim sheriffs (#466).
export type ListedSheriff = { name: string; note?: string; as_of: string; source: { title: string; publisher: string; url: string }; check: string };
export function listedSheriff(directory: CurrentSheriffs, s: CurrentSheriff): ListedSheriff {
  const publisher = listedBy(directory, s.state);
  return {
    name: s.name,
    ...(s.note ? { note: s.note } : {}),
    as_of: s.retrieved,
    source: { title: directory.states[s.state]?.title ?? "State sheriffs' directory", publisher, url: s.source_url },
    check: `Listed by the ${publisher} as of ${s.retrieved}, the day 287(g) Watch read the list; the list itself may be older. Directories lag resignations, deaths, appointments and interim sheriffs, so confirm with the county or the sheriff's office before naming this person as the sitting sheriff.`,
  };
}
export const lastName = (name: string) => placeKey(name.replace(/,?\s+(jr|sr|ii|iii|iv)\.?$/i, "").replace(/"[^"]*"/g, "")).split(" ").at(-1) ?? "";

export const searchAgencies: ToolDef<SearchArgs, SearchRow[]> = {
  name: "search_agencies",
  title: "Search 287(g) agencies",
  description:
    "Find agencies on ICE's 287(g) roster. q takes an agency name, a county, a city or town (\"Henderson, NV\": every agency in its county or counties is checked) or a region people name (South Florida, the Las Vegas area, Southern Nevada, Rio Grande Valley, Dallas-Fort Worth, in English or Spanish). Filters: state, county_fips, model, agency_type, status (active by default). One call answers \"does this place have it\"; the notes say what was matched and how. Returns slim rows, each with the agency's slug and page.",
  inputSchema: {
    type: "object",
    properties: {
      q: { type: "string", description: "An agency name, a county, a city or town (optionally \"City, ST\"), a ZIP code, a region such as South Florida or the Rio Grande Valley, or the name of an official printed in an agreement, such as a sheriff who signed one; accent-insensitive" },
      state: { type: "string", description: "Two-letter state or territory code" },
      county_fips: { type: "string", description: "Five-digit county FIPS code" },
      model: { type: "string", description: "JEM, TFM or WSO" },
      agency_type: { type: "string", description: "County, Municipality or State Agency" },
      status: { type: "string", enum: ["active", "terminated", "pending", "all"], description: "Default active" },
      limit: { type: "integer", minimum: 1, description: "Page size, default 50, at most 100" },
      cursor: { type: "string", description: "next_cursor from the last page" },
    },
    additionalProperties: false,
  },
  async run(args, data, ctx) {
    const notes: string[] = [];
    const limit = clampLimit(args.limit, 50, 100, notes);
    const status = args.status ?? "active";
    const split = args.q ? splitState(args.q, data.stateNames) : { q: "" };
    // "near Orlando" asks about Orlando.
    split.q = split.q.replace(/^(near|around|outside of|outside|cerca de|alrededor de)\s+/i, "");
    // "the south side of Chicago" asks about Chicago, since the roster has no neighborhoods (#459).
    // Only these phrasings: North Las Vegas and West Palm Beach are places of their own.
    const part = split.q.match(/^(?:the\s+)?(?:(?:far\s+)?(?:north|south|east|west|northwest|northeast|southwest|southeast)\s+side\s+of|downtown|(?:el\s+)?lado\s+(?:norte|sur|este|oeste)\s+de|el\s+centro\s+de)\s+(.+)$/i);
    if (part) {
      notes.push(`"${split.q}" is part of ${part[1]}. The roster has no neighborhoods, so this covers all of ${part[1]}; say so in the answer`);
      split.q = part[1];
    }
    const state = args.state?.toUpperCase() ?? split.state;
    if (state && !data.stateNames[state]) throw new ToolError(`state must be a two-letter code; ${args.state} is not one`);
    if (!args.state && split.state) notes.push(`Read "${args.q}" as ${split.q} in ${data.stateNames[split.state]}`);
    const model = args.model ? MODEL_ALIASES[fold(args.model)] : undefined;
    if (args.model && !model) throw new ToolError("model must be Jail Enforcement Model, Task Force Model or Warrant Service Officer");
    const type = args.agency_type ? typeKey(args.agency_type) : undefined;
    const q = placeKey(split.q);

    const pools = { active: data.active, terminated: data.terminated, pending: data.pending };
    const pool = status === "all" ? [...data.active, ...data.terminated, ...data.pending] : pools[status];
    const filtered = (as: AgencyRecord[]) =>
      as
        .filter((a) => !state || a.state === state)
        .filter((a) => !args.county_fips || a.county_fips === args.county_fips)
        .filter((a) => !model || a.models.includes(model))
        .filter((a) => !type || (a.agency_type !== undefined && typeKey(a.agency_type) === type));
    const named = (a: AgencyRecord) => !q || placeKey(a.name).includes(q) || (a.county ? placeKey(a.county).includes(q) : false);

    // Rows before 2025 have no county column, and a few have "#NA": a sheriff's
    // office still says its county in its name.
    const countyLabel = (a: AgencyRecord): string | undefined => {
      if (isCounty(a.county, a.state)) return a.county;
      const inName = a.name.match(/^(.+? (?:County|Parish))\b/)?.[1];
      return inName && isCounty(inName, a.state) ? inName : undefined;
    };
    // An agency is in a county when its county FIPS matches, or, lacking a FIPS, its county label does.
    const inCounty = (a: AgencyRecord, h: PlaceHit): boolean => {
      if (a.county_fips) return a.county_fips === h.county_fips;
      const own = a.state === h.state ? countyLabel(a) : undefined;
      return own !== undefined && placeKey(own) === placeKey(h.county);
    };
    const isStatewide = (a: AgencyRecord) => a.agency_type !== undefined && typeKey(a.agency_type) === "sta";

    const byName = (x: AgencyRecord, y: AgencyRecord) => x.state.localeCompare(y.state) || x.name.localeCompare(y.name) || x.slug.localeCompare(y.slug);
    const toRow = (a: AgencyRecord, via?: PlaceHit): SearchRow => ({
      slug: a.slug,
      name: a.name,
      state: a.state,
      county: a.county,
      agency_type: a.agency_type,
      primary_model: a.primary_model,
      models: a.models,
      signed_date: a.signed_date,
      terminated_date: a.terminated_date ?? undefined,
      status: a.status,
      page: agencyPage(ctx, a.slug),
      roster_corrections: a.roster_corrections?.length ? a.roster_corrections : undefined,
      in_county_of: via ? `${via.name}, ${via.state}` : undefined,
    });
    const region = q && !args.county_fips ? findRegion(split.q) : undefined;
    if (region && (!state || state === region.state)) {
      const regionName = region.name;
      const stateName = data.stateNames[region.state] ?? region.state;
      const countyOf = (a: AgencyRecord): string | undefined => {
        if (a.state !== region.state || isStatewide(a)) return undefined;
        if (a.county_fips) return region.counties.includes(a.county_fips) ? a.county_fips : undefined;
        const own = countyLabel(a);
        return own === undefined ? undefined : region.counties.find((f) => placeKey(countyName(f)) === placeKey(own));
      };
      const sameFilters = (a: AgencyRecord) => (!model || a.models.includes(model)) && (!type || (a.agency_type !== undefined && typeKey(a.agency_type) === type));
      const found = pool.filter(sameFilters).filter((a) => countyOf(a)).sort(byName);
      const inState = pool.filter(sameFilters).filter((a) => a.state === region.state).length;
      const nationwide = pool.filter(sameFilters).length;
      const rows = found.map((a) => toRow(a));
      const { rows: pageRows, next_cursor } = page(rows, limit, args.cursor, args as Record<string, unknown>, data.provenance.built);
      const scope = status === "all" ? "" : `${status} `;
      const pct = (n: number, of: number) => (!n || !of ? "0%" : n / of < 0.001 ? "under 0.1%" : `${((100 * n) / of).toFixed(1)}%`);
      const tally = (xs: (string | undefined)[]) => [...xs.reduce((m, x) => (x ? m.set(x, (m.get(x) ?? 0) + 1) : m), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
      const byCounty = region.counties.map((f) => [f, found.filter((a) => countyOf(a) === f).length] as const);
      const statewide = pool.filter(sameFilters).filter((a) => a.state === region.state && isStatewide(a)).length;
      notes.push(
        `${rows.length} matching agencies; ${pageRows.length} on this page`,
        `${regionName} here means ${region.counties.map(countyName).join(", ")}, ${stateName}. Say so in the answer; next has wider and narrower searches`,
        `${found.length} ${scope}${found.length === 1 ? "agency" : "agencies"} in ${regionName} as of ${data.provenance.roster.snapshot_date}: ${pct(found.length, inState)} of ${stateName}'s ${inState} and ${pct(found.length, nationwide)} of ${nationwide.toLocaleString("en-US")} nationwide. By county: ${byCounty.map(([f, n]) => `${countyName(f)} ${n}`).join(", ")}. By primary model: ${tally(found.map((a) => a.primary_model)).map(([m, n]) => `${m} ${n}`).join(", ") || "none"}. Lead the answer with these figures`,
      );
      if (statewide) notes.push(`${statewide} ${stateName} state ${statewide === 1 ? "agency works" : "agencies work"} statewide, including in ${regionName}, and ${statewide === 1 ? "is" : "are"} not in this list`);
      return {
        data: pageRows,
        as_of: { roster: data.provenance.roster.snapshot_date },
        sources: [stateSource(ctx, region.state, stateName), rosterSource(data.provenance), PLACES_SOURCE],
        notes,
        next: defined(
          ...byCounty.filter(([, n]) => n).slice(0, 4).map(([f, n]): Next => ({ tool: "search_agencies", args: { county_fips: f, ...(status === "active" ? {} : { status }) }, why: `${n} ${scope}${n === 1 ? "agency" : "agencies"} in ${countyName(f)}, ${region.state}` })),
          statewide ? { tool: "search_agencies", args: { state: region.state, agency_type: "State Agency" }, why: `${statewide} state ${statewide === 1 ? "agency" : "agencies"} in ${stateName}` } : undefined,
          ...related(region).map((r): Next => ({ tool: "search_agencies", args: { q: r.name }, why: `${r.name} (${r.counties.map(countyName).join(", ")}) is ${r.counties.length > region.counties.length ? "wider" : r.counties.length < region.counties.length ? "narrower" : "a neighboring area"}` })),
          stateNext(data, region.state),
          recentChangesNext(data, region.state),
        ),
        total: rows.length,
        next_cursor,
      };
    }

    // A ZIP code: the agencies that police it, by its cities and its counties (#438).
    const zipCode = split.q.match(/^(?:zip(?: code)?\s*)?(\d{5})(?:-\d{4})?$/i)?.[1];
    if (zipCode) {
      const asOf = data.provenance.roster.snapshot_date;
      const lookup = data.zipLookup ? await data.zipLookup() : null;
      const entry = lookup?.zips[zipCode];
      const sources = [rosterSource(data.provenance), ...(lookup ? [{ title: lookup.source.title, url: lookup.source.url, publisher: lookup.source.publisher }] : [])];
      if (!lookup || !entry) {
        notes.push(
          !lookup
            ? "Search by ZIP code is not part of this build of the data; search by the city or county instead"
            : `${zipCode} is not a ZIP code area in the Census Bureau's 2020 lists; a ZIP used only for post office boxes or one building has no area. Search by the city or county instead`,
        );
        return { data: [], as_of: { roster: asOf }, sources, notes, total: 0 };
      }
      const [zipCounties, zipCities = []] = entry;
      const zipState = countyState(zipCounties[0][0]) ?? "";
      const stateName = data.stateNames[zipState] ?? zipState;
      const cityKeys = zipCities.map(([n]) => placeKey(n));
      const countyLevel = (a: AgencyRecord) => a.agency_type !== undefined && typeKey(a.agency_type) === "cou";
      const forCity = (a: AgencyRecord) => a.state === zipState && !countyLevel(a) && cityKeys.some((k) => ` ${placeKey(a.name)} `.includes(` ${k} `));
      const inZipCounty = (a: AgencyRecord) =>
        a.state === zipState && zipCounties.some(([f]) => (a.county_fips ? a.county_fips === f : countyLabel(a) !== undefined && placeKey(countyLabel(a)!) === placeKey(countyName(f))));
      const cityRows = filtered(pool).filter((a) => !isStatewide(a) && forCity(a)).sort(byName);
      const countyRows = filtered(pool).filter((a) => !isStatewide(a) && countyLevel(a) && inZipCounty(a)).sort(byName);
      const rows = [...cityRows, ...countyRows].map((a) => toRow(a));
      const { rows: pageRows, next_cursor } = page(rows, limit, args.cursor, args as Record<string, unknown>, data.provenance.built);
      const scope = status === "all" ? "" : `${status} `;
      const outside = 100 - zipCities.reduce((n, [, s]) => n + s, 0);
      notes.push(
        `${rows.length} matching agencies; ${pageRows.length} on this page`,
        `ZIP ${zipCode}, as the Census Bureau maps it, lies in ${zipCounties.map(([f, s]) => `${countyName(f)} (${s}% of its land)`).join(", ")}, ${stateName}${zipCities.length ? `, and takes in ${zipCities.map(([n, s]) => `${n} (${s}%)`).join(", ")}` : ", outside any city"}${zipCities.length && outside >= 5 ? `; about ${outside}% is outside any city and policed by the county sheriff` : ""}`,
        rows.length
          ? `Agencies whose area takes in ZIP ${zipCode}: ${rows.map((r) => r.name).join(", ")}. Departments elsewhere in the county are left out; search the county for them`
          : `No ${scope}agency that polices ZIP ${zipCode} is on ICE's roster as of ${asOf}: none named for ${zipCities.length ? zipCities.map(([n]) => n).join(" or ") : "a city in it"}, and no county-level agency in ${zipCounties.map(([f]) => countyName(f)).join(" or ")}. That does not rule out state agencies or other cooperation with ICE`,
      );
      return {
        data: pageRows,
        as_of: { roster: asOf },
        sources: [stateSource(ctx, zipState, stateName), ...sources],
        notes,
        next: defined(...zipCounties.slice(0, 3).map(([f]): Next => ({ tool: "search_agencies", args: { county_fips: f }, why: `every agency in ${countyName(f)}, ${zipState}` })), stateNext(data, zipState)),
        total: rows.length,
        next_cursor,
      };
    }

    // The places q names, as a city, town or county. A city wins over a county
    // of the same name somewhere else in its state ("Austin" is the city in
    // Travis County, not Austin County) unless q says county; the county is
    // set aside and offered as a follow-up.
    let hits = q && !args.county_fips ? findPlaces(split.q, state) : [];
    const setAside: PlaceHit[] = [];
    if (!/\b(county|parish)\b/.test(q)) {
      const cities = hits.filter((h) => h.kind !== "county");
      for (const h of hits) if (h.kind === "county" && cities.some((c) => c.state === h.state) && !cities.some((c) => c.county_fips === h.county_fips)) setAside.push(h);
      if (setAside.length) hits = hits.filter((h) => !setAside.includes(h));
    }
    // Rows found only because the set-aside county carries the name.
    const viaSetAside = (a: AgencyRecord) => setAside.some((h) => inCounty(a, h) && !placeKey(a.name).replace(placeKey(h.county), " ").includes(q));
    const direct = filtered(pool).filter(named).filter((a) => !viaSetAside(a));

    // Nothing by that name anywhere: the names it could be, by spelling or as
    // part of a longer name. One candidate is read as the place, and the answer
    // says so; several are listed for the person to choose from.
    // No agency or place by that name: a person named in agreements, such as a sheriff who signed one (#438).
    const byPerson = q && !args.county_fips && !hits.length && !direct.length;
    const people = byPerson ? namedIn(filtered(pool), q) : [];
    // And a 2026 sheriff candidate, from 287(g) Watch's elections data (#443).
    const electionsData = byPerson && data.elections ? await data.elections() : null;
    const races = candidatesNamed(electionsData, q);
    // And a sitting sheriff, from the state sheriffs' associations' directories or the state's own list (#446).
    const directory = byPerson && data.currentSheriffs ? await data.currentSheriffs() : null;
    const sitting = sheriffsNamed(directory, q);
    const officeIn = (fips: string) => filtered(pool).find((a) => a.county_fips === fips && /sheriff/i.test(a.name));
    if (people.length || races.length || sitting.length) {
      const bySlug = new Map<string, SearchRow>();
      const rowFor = (a: AgencyRecord) => bySlug.get(a.slug) ?? bySlug.set(a.slug, toRow(a)).get(a.slug)!;
      for (const { a, name, role } of people) rowFor(a).named_in_agreement = { name, role };
      const inPool = new Set(filtered(pool).map((a) => a.slug));
      for (const c of races) if (c.slug !== null && inPool.has(c.slug)) rowFor(data.bySlug.get(c.slug)!).sheriff_candidate = { name: c.name, result: c.result, signed_agreement: c.signed_agreement, election_date: c.election_date };
      for (const s of sitting) {
        const office = officeIn(s.county_fips);
        if (office) rowFor(office).listed_sheriff = listedSheriff(directory!, s);
      }
      const rows = [...bySlug.values()];
      const { rows: pageRows, next_cursor } = page(rows, limit, args.cursor, args as Record<string, unknown>, data.provenance.built);
      const asOf = data.provenance.roster.snapshot_date;
      notes.push(`${rows.length} matching agencies; ${pageRows.length} on this page`);
      if (people.length) {
        notes.push(
          `"${split.q}" matches a person named in ${people.length === 1 ? "this agency's" : "these agencies'"} 287(g) agreements, as printed there (named_in_agreement gives the name and role). The name dates from the signing, and the person may have left the agency since`,
          "Names are read from the agreement PDFs and are on file for only some agencies, so a name missing here says nothing about whether that person's agency has an agreement",
        );
      }
      if (rows.some((r) => r.listed_sheriff)) notes.push(`listed_sheriff is the sheriff a directory lists for the county, as of the day 287(g) Watch read it, from the list its source names. Give both whenever you name the person, and say the name should be confirmed with the county or the sheriff's office (listed_sheriff.check). 287(g) Watch reads ${Object.keys(directory!.states).join(", ")} so far; elsewhere a sitting sheriff is found only through an agreement or a 2026 race`);
      if (rows.some((r) => r.sheriff_candidate)) notes.push(`"${split.q}" matches a 2026 sheriff candidate (sheriff_candidate gives the result and whether that candidate signed the office's 287(g) agreement), from 287(g) Watch's elections data, compiled from state and county election offices. It covers 2026 races only`);
      if (rows.length > 1) notes.push("These rows may name different people who share a name; check each agency and state before treating them as one person");
      for (const c of races.filter(({ slug }) => slug === null || !data.bySlug.has(slug))) notes.push(`${c.name} was a 2026 candidate for ${c.office} (${c.result}). That office is not on ICE's 287(g) roster, active, pending or terminated, as of ${asOf}`);
      for (const s of sitting.filter((x) => !officeIn(x.county_fips))) notes.push(`${s.name} is the sheriff of ${s.county}, ${s.state}${s.note ? ` (${s.note})` : ""}, per the ${listedBy(directory!, s.state)}, read ${s.retrieved}. That county's sheriff's office is not on ICE's 287(g) roster as of ${asOf}`);
      // Two sources can disagree: a directory that lags, or a winner not yet sworn in. Neither is assumed (#446).
      for (const c of races.filter((x) => /^(won|ran unopposed)/.test(x.result))) {
        const s = directory?.sheriffs.find((x) => x.county_fips === c.fips);
        if (s && lastName(s.name) !== lastName(c.name)) notes.push(`${c.name} ${c.result} for ${s.county}, ${s.state}, but the ${listedBy(directory!, s.state)} still lists ${s.name} (read ${s.retrieved}). The directory may lag, or the winner may not have taken office yet: check before naming either as the sitting sheriff`);
      }
      for (const s of sitting) {
        const winner = (electionsData?.counties[s.county_fips]?.candidates?.candidates ?? []).find((x) => x.status === "winner" || x.status === "unopposed");
        if (winner && lastName(winner.name) !== lastName(s.name)) notes.push(`For ${s.county}, ${s.state}, the ${listedBy(directory!, s.state)} lists ${s.name} (read ${s.retrieved}), but ${winner.name} won the ${electionsData!.counties[s.county_fips].candidates!.contest_date ?? "2026"} election. The directory may lag, or the winner may not have taken office yet: check before naming either as the sitting sheriff`);
      }
      const only = [...new Set(rows.map((r) => r.state))];
      const raceSources = [...new Map(races.map((c) => [c.source.url, c.source])).values()].map((x) => ({ title: x.title, url: x.url, publisher: "Election office" }));
      const directorySources = [...new Map(sitting.map((x) => [x.source_url, x])).values()].map((x) => ({ title: directory!.states[x.state]?.title ?? "State sheriffs' association directory", url: x.source_url, publisher: listedBy(directory!, x.state), retrieved: x.retrieved }));
      return { data: pageRows, as_of: { roster: asOf, ...(sitting.length ? { current_sheriffs: directory!.built } : {}) }, sources: [only.length === 1 ? stateSource(ctx, only[0], data.stateNames[only[0]] ?? only[0]) : siteSource(ctx), rosterSource(data.provenance), ...raceSources, ...directorySources], notes, next: defined(rows.length === 1 ? agencyNext(rows[0]) : undefined), total: rows.length, next_cursor };
    }
    const close = q && !args.county_fips && !hits.length && !direct.length ? closePlaces(split.q, state) : [];
    const closeNames = new Set(close.map((h) => `${h.name}|${h.state}`));
    const readAs = closeNames.size === 1 ? close[0] : undefined;
    if (readAs) hits = close;

    const counties = [...new Map(hits.map((h) => [h.county_fips, h])).values()];
    const hitStates = [...new Set(hits.map((h) => h.state))].sort();
    const placeOf = (a: AgencyRecord): PlaceHit | undefined => counties.find((h) => inCounty(a, h));

    // The county's agencies are added only when the place is not in doubt: one
    // state, and one place (a city can span counties; two townships or two
    // cities with one name are different places). "Collier County Sheriff"
    // names an agency, so when it is found the rest of the county is a
    // follow-up, not part of the answer.
    const townships = hits.filter((h) => h.kind === "township");
    const unclear: "states" | "places" | "close" | undefined =
      closeNames.size > 1 ? "close" : hitStates.length > 1 ? "states" : townships.length > 1 || hits.some((h) => h.shared) || counties.length > MAX_PLACE_COUNTIES ? "places" : undefined;
    const foundByName = direct.length > 0 && namesAgency(split.q);
    const expand = counties.length > 0 && !unclear && !foundByName;
    const nearbyIn = (as: AgencyRecord[], seen: Set<string>) => (expand ? filtered(as).filter((a) => !seen.has(a.slug) && !isStatewide(a) && placeOf(a)) : []);
    const nearby = nearbyIn(pool, new Set(direct.map((a) => a.slug)));
    // A sheriff's area takes in every part of the county; another town's police do not (#418).
    const countyWide = (a: AgencyRecord) => a.agency_type !== undefined && typeKey(a.agency_type) === "cou";
    const askedPlace = hits.some((h) => h.kind !== "county");
    const byReach = (x: AgencyRecord, y: AgencyRecord) => (askedPlace ? Number(countyWide(y)) - Number(countyWide(x)) : 0) || byName(x, y);
    const rows = [...direct.sort(byName).map((a) => toRow(a)), ...nearby.sort(byReach).map((a) => toRow(a, placeOf(a)))];

    const asOf = data.provenance.roster.snapshot_date;
    const scope = status === "all" ? "" : `${status} `;
    const some = <T,>(xs: T[], show: (x: T) => string, max = 8) => `${xs.slice(0, max).map(show).join("; ")}${xs.length > max ? `; and ${xs.length - max} more` : ""}`;
    const label = (h: PlaceHit) => (h.kind === "county" ? `${h.name}, ${h.state}` : `${h.name}, ${h.state} (${h.county})`);
    if (readAs) notes.push(`"${split.q}" is not a name in the Census Bureau's lists${state ? ` for ${data.stateNames[state]}` : ""}. Read as the closest one, ${label(readAs)}; say so in the answer`);
    for (const h of setAside) {
      const n = filtered(pool).filter((a) => inCounty(a, h)).length;
      notes.push(`${h.name}, ${h.state} is a different place from ${some([...new Map(hits.filter((x) => x.state === h.state && x.kind !== "county").map((x) => [x.name, x])).values()], (x) => x.name, 2)} and is left out; it has ${n} ${scope}${n === 1 ? "agency" : "agencies"} on the roster`);
    }
    if (expand) {
      if (!readAs) notes.push(`"${split.q}" in the Census Bureau's lists: ${some(hits, label)}`);
      if (nearby.length && !askedPlace) notes.push(`${nearby.length} of these rows ${nearby.length === 1 ? "is an agency" : "are agencies"} ICE lists in the same county as ${split.q}, not named for it; ${nearby.length === 1 ? "it carries" : "they carry"} in_county_of. Each holds its own agreement`);
      if (askedPlace && expand) {
        const wide = nearby.filter(countyWide);
        const towns = nearby.length - wide.length;
        const where = [...new Set(counties.map((h) => h.county))].join(", ");
        if (hits.every((h) => h.kind === "county" || / CDP$/.test(h.name))) notes.push(`${split.q} is not a city: the Census Bureau counts it as an unincorporated community, so the county sheriff polices it and it has no police department of its own`);
        notes.push(
          wide.length
            ? `Agencies whose area takes in ${split.q}: ${direct.length ? `${direct.map((a) => a.name).join(", ")}, and ` : ""}the county-level ${wide.length === 1 ? "agency" : "agencies"} of ${where}: ${wide.map((a) => a.name).join(", ")} (ICE's agency type: County). Lead with ${direct.length + wide.length === 1 ? "it" : "them"}`
            : `No county-level agency in ${where} is on the roster${direct.length ? `; ${direct.map((a) => a.name).join(", ")} ${direct.length === 1 ? "is" : "are"} the one${direct.length === 1 ? "" : "s"} named for ${split.q}` : ""}`,
        );
        if (towns) notes.push(`The other ${towns} ${towns === 1 ? "row is a local department" : "rows are local departments"} elsewhere in ${where} (other towns, campuses), listed last with in_county_of. They do not police ${split.q}; do not count them as ${split.q}'s agreements`);
      }
      // Agencies ICE's file gives no usable county cannot be ruled in or out by county.
      const st = hitStates[0];
      const adrift = filtered(pool).filter((a) => a.state === st && !a.county_fips && !countyLabel(a) && !isStatewide(a) && !named(a));
      if (adrift.length) {
        const n = adrift.length;
        notes.push(`${n} other ${scope}${n === 1 ? "agency" : "agencies"} in ${data.stateNames[st] ?? st} ${n === 1 ? "has" : "have"} no county on ICE's roster that can be matched, so the county check cannot rule ${n === 1 ? "it" : "them"} in or out${n <= 4 ? `: ${adrift.map((a) => a.name).join("; ")}` : "; search by agency name to be sure"}`);
      }
    } else if (unclear === "states") {
      notes.push(`"${split.q}" is a place in ${hitStates.length} states: ${some(hits, label)}. Only agencies with ${split.q} in their name or county are returned; add state to get every agency in the place's county`);
    } else if (unclear === "close") {
      notes.push(`"${split.q}" is not a name in the Census Bureau's lists${state ? ` for ${data.stateNames[state]}` : ""}. The closest: ${some(close, (h) => `${label(h)}, county_fips ${h.county_fips}`)}. No place was checked; search again with the county_fips of the one meant`);
    } else if (unclear === "places") {
      notes.push(`"${split.q}" is more than one place in ${data.stateNames[hitStates[0]] ?? hitStates[0]}: ${some(counties, (h) => `${h.name} (${h.county}, county_fips ${h.county_fips})`)}. Only agencies with ${split.q} in their name or county are returned; search again with the county_fips of the one meant`);
    }
    if (q && rows.length === 0) {
      if (expand) {
        const where = [...new Set(counties.map((h) => `${h.county}, ${h.state}`))].join(" or ");
        notes.push(`No ${scope}local or county agency on ICE's roster as of ${asOf} has ${split.q} in its name or is listed in ${where}. ICE's roster shows no ${scope}287(g) agreement there on that date. That is not the same as no cooperation with ICE: detainer practices and detention contracts are not 287(g) and are not in this data`);
      } else if (unclear) {
        notes.push(`No ${scope}agency on ICE's roster as of ${asOf} has ${split.q} in its name or county. The place's county was not checked, because ${unclear === "close" ? "the name is not in the Census Bureau's lists as written" : "the name fits more than one place"}`);
      } else {
        notes.push(`No ${scope}agency on ICE's roster as of ${asOf} has "${split.q}" in its name or county${state ? ` in ${data.stateNames[state]}` : ""}, and it is not a city, town or county name in the Census Bureau's lists${state ? " for that state" : ""}. Check the spelling. If it is a neighborhood or another informal name, search the city or county it is in, or a region. If it is a person, such as a sheriff, names are on file only where the agreement PDF could be read: search their county instead`);
      }
    }

    // Matches the status filter left out, so "no" is not mistaken for "never".
    const elsewhere: Next[] = [];
    if (q && status !== "all") {
      const others = (["active", "terminated", "pending"] as const).filter((s) => s !== status).map((s) => {
          const d = filtered(pools[s]).filter(named);
          return { s, n: d.length + nearbyIn(pools[s], new Set(d.map((a) => a.slug))).length };
        }).filter((x) => x.n > 0);
      if (others.length) {
        const { cursor: _cursor, limit: _limit, ...rest } = args;
        elsewhere.push({ tool: "search_agencies", args: { ...rest, status: "all" }, why: `${others.map((x) => `${x.n} ${x.s}`).join(" and ")} ${others.reduce((s, x) => s + x.n, 0) === 1 ? "agency also matches" : "agencies also match"}` });
      }
    }
    const placeState = state ?? (expand ? hitStates[0] : undefined);
    const lone = rows.length === 1 ? data.bySlug.get(rows[0].slug) : undefined;
    const stateAgencies = placeState && hits.length && type === undefined ? data.active.filter((a) => a.state === placeState && a.agency_type !== undefined && typeKey(a.agency_type) === "sta").length : 0;

    const { rows: pageRows, next_cursor } = page(rows, limit, args.cursor, args as Record<string, unknown>, data.provenance.built);
    notes.unshift(`${rows.length} matching agencies; ${pageRows.length} on this page`);
    const askedRegion = q ? directionState(split.q, data.stateNames) : undefined;
    if (askedRegion) {
      const defined_ = REGIONS.filter((r) => r.state === askedRegion).map((r) => r.name);
      notes.push(`"${split.q}" is not a region 287(g) Watch defines${defined_.length ? `; in ${data.stateNames[askedRegion]} it defines ${defined_.join(", ")}` : ""}. Any rows here matched by name, not by place. For another part of the state, search its counties one by one with county_fips`);
    }
    const states = new Set(rows.length ? rows.map((r) => r.state) : placeState ? [placeState] : []);
    const only = states.size === 1 ? [...states][0] : undefined;
    const next = defined(
      rows.length === 1 ? agencyNext(rows[0]) : undefined,
      lone && !nearby.length ? countyNext(data, lone) : undefined,
      ...elsewhere,
      ...setAside.flatMap((h): Next[] => {
        const n = filtered(pool).filter((a) => inCounty(a, h)).length;
        return n ? [{ tool: "search_agencies", args: { county_fips: h.county_fips, ...(status === "active" ? {} : { status }) }, why: `${h.name}, ${h.state} is a separate county with ${n} ${scope}${n === 1 ? "agency" : "agencies"}` }] : [];
      }),
      ...(unclear === "close" ? [...new Map(close.map((h) => [h.county_fips, h])).values()].slice(0, 4).map((h): Next => ({ tool: "search_agencies", args: { county_fips: h.county_fips }, why: `${label(h)} is one of the places "${split.q}" could be` })) : []),
      stateAgencies && placeState ? { tool: "search_agencies", args: { state: placeState, agency_type: "State Agency" }, why: `${stateAgencies} state ${stateAgencies === 1 ? "agency" : "agencies"} in ${data.stateNames[placeState]} ${stateAgencies === 1 ? "is" : "are"} on the roster` } : undefined,
      only ? stateNext(data, only) : undefined,
      only ? recentChangesNext(data, only) : undefined,
    );
    return {
      data: pageRows,
      as_of: { roster: asOf },
      sources: [only ? stateSource(ctx, only, data.stateNames[only] ?? only) : siteSource(ctx), rosterSource(data.provenance), ...(hits.length ? [PLACES_SOURCE] : [])],
      notes,
      next,
      total: rows.length,
      next_cursor,
    };
  },
};
