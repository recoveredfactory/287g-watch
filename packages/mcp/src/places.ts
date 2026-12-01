// Which county a city, town or township is in. People ask about a city, and the
// agreement is usually held by the county sheriff, so search_agencies resolves a
// place name to its county here and returns that county's agencies as well.
// The table is the Census Bureau's 2020 code lists (scripts/build-places.mjs).
import table from "./data/places.json" with { type: "json" };
import type { Source } from "./envelope.ts";
import { fold } from "./sanitize.ts";

type County = { n: string; s: string; p?: string[]; t?: string[] };
const COUNTIES = table.counties as Record<string, County>;
const SHARED = table.shared as Record<string, string[]>;

export const PLACES_SOURCE: Source = { title: table.source.title, url: table.source.url, publisher: table.source.publisher };

export type PlaceHit = {
  // The Census name, e.g. "Henderson city" or "Washoe County".
  name: string;
  state: string;
  kind: "place" | "township" | "county";
  county_fips: string;
  county: string;
  // True when two different places in the state carry this name.
  shared?: boolean;
  // True when the phrase is an everyday name for the place, not its Census name.
  alias?: boolean;
};

// Census designators are lowercase ("Las Vegas city"), which keeps "Carson City" whole.
const PLACE_SUFFIX = / (city and borough|consolidated government|metropolitan government|unified government|metro government|urban county|charter township|metro township|zona urbana|city|town|village|borough|CDP|comunidad|township|municipality|plantation|corporation|gore|grant|location|purchase)$/;
const COUNTY_SUFFIX = / (County|Parish|Borough|Census Area|Municipality|Municipio|City and Borough|Planning Region|city)$/;
// Consolidated city-counties: "Nashville-Davidson metropolitan government (balance)".
const CONSOLIDATED = /government|urban county|\(balance\)| County$/;

// fold(), plus the abbreviations people and the Census disagree on.
export function placeKey(s: string): string {
  return fold(s)
    .replace(/\bsainte\b/g, "ste")
    .replace(/\bsaint\b/g, "st")
    .replace(/\bfort\b/g, "ft")
    .replace(/\bmount\b/g, "mt");
}

let index: Map<string, PlaceHit[]> | undefined;

function build(): Map<string, PlaceHit[]> {
  const out = new Map<string, PlaceHit[]>();
  const add = (key: string, hit: PlaceHit) => {
    if (!key) return;
    const list = out.get(key);
    if (!list) out.set(key, [hit]);
    else if (!list.some((h) => h.county_fips === hit.county_fips && h.name === hit.name)) list.push(hit);
  };
  for (const [fips, c] of Object.entries(COUNTIES)) {
    const county: PlaceHit = { name: c.n, state: c.s, kind: "county", county_fips: fips, county: c.n };
    add(placeKey(c.n), county);
    add(placeKey(c.n.replace(COUNTY_SUFFIX, "")), county);
    for (const [kind, names] of [["place", c.p ?? []], ["township", c.t ?? []]] as const) {
      for (const name of names) {
        const hit: PlaceHit = { name, state: c.s, kind, county_fips: fips, county: c.n, ...(kind === "place" && SHARED[c.s]?.includes(name) ? { shared: true } : {}) };
        const base = name.replace(/ \(balance\)$/, "").replace(PLACE_SUFFIX, "");
        add(placeKey(base), hit);
        if (kind === "place" && CONSOLIDATED.test(name) && /[-/]/.test(base)) add(placeKey(base.split(/[-/]/)[0]), hit);
        // "San Buenaventura (Ventura) city": both names. "Lynchburg, Moore County
        // metropolitan government": the part before the comma.
        const alt = base.match(/^(.+?) \((.+)\)$/);
        if (alt) for (const part of [alt[1], alt[2]]) add(placeKey(part), hit);
        if (base.includes(",")) add(placeKey(base.split(",")[0]), hit);
        for (const [alias, to] of Object.entries(EVERYDAY)) if (to.state === c.s && to.name === name) add(alias, { ...hit, alias: true });
      }
    }
  }
  return out;
}

// Names people use that the Census Bureau's lists do not: the Census calls
// Idaho's capital "Boise City" and Honolulu "Urban Honolulu". Keys are placeKey
// forms. Kept short on purpose: an entry here overrides nothing, it only adds
// the place to whatever else carries the name.
const EVERYDAY: Record<string, { name: string; state: string }> = {
  boise: { name: "Boise City city", state: "ID" },
  honolulu: { name: "Urban Honolulu CDP", state: "HI" },
  vegas: { name: "Las Vegas city", state: "NV" },
  philly: { name: "Philadelphia city", state: "PA" },
  nola: { name: "New Orleans city", state: "LA" },
  nyc: { name: "New York city", state: "NY" },
  okc: { name: "Oklahoma City city", state: "OK" },
  slc: { name: "Salt Lake City city", state: "UT" },
  indy: { name: "Indianapolis city (balance)", state: "IN" },
  jax: { name: "Jacksonville city", state: "FL" },
  "san fran": { name: "San Francisco city", state: "CA" },
  "st pete": { name: "St. Petersburg city", state: "FL" },
  "washington dc": { name: "Washington city", state: "DC" },
};

const LEADING = /^(city|town|village|township|borough) of /;
const AGENCY_WORDS = new Set(["police", "sheriff", "sheriffs", "s", "pd", "so", "dept", "department", "office", "marshal", "marshals", "constable", "constables", "public", "safety", "law", "enforcement", "jail", "corrections"]);

// Whether the phrase ends in agency words ("Henderson police"), so it names an
// agency and not just a place.
export function namesAgency(q: string): boolean {
  const words = placeKey(q).split(" ");
  return words.length > 1 && AGENCY_WORDS.has(words[words.length - 1]);
}

// The places and counties a search phrase names, in one state when given.
// "Henderson", "City of Henderson" and "Henderson police" all find Henderson
// city. A township is offered only when no city, town or county has the name,
// or when the phrase says township.
export function findPlaces(q: string, state?: string): PlaceHit[] {
  index ??= build();
  const { key, wantsTownship } = placePhrase(q);
  const exact = pick(index.get(key) ?? [], state, wantsTownship);
  if (exact.length) return exact;
  // "New York City", "Reno city": the Census name without its designator.
  const bare = key.replace(/ (city|town|village|borough)$/, "");
  return bare === key ? [] : pick(index.get(bare) ?? [], state, wantsTownship).filter((h) => h.kind !== "county");
}

function placePhrase(q: string): { key: string; wantsTownship: boolean } {
  let key = placeKey(q).replace(LEADING, "");
  const wantsTownship = /\b(township|twp)\b/.test(key);
  key = key.replace(/\b(township|twp)\b/g, " ").replace(/\s+/g, " ").trim();
  const words = key.split(" ");
  while (words.length > 1 && AGENCY_WORDS.has(words[words.length - 1])) words.pop();
  return { key: words.join(" "), wantsTownship };
}

function pick(found: PlaceHit[], state: string | undefined, wantsTownship: boolean): PlaceHit[] {
  const hits = found.filter((h) => !state || h.state === state);
  const townships = hits.filter((h) => h.kind === "township");
  const others = hits.filter((h) => h.kind !== "township");
  if (wantsTownship && townships.length) return townships;
  return others.length ? others : townships;
}

// More names than this is no match: too many places share a common word.
const MAX_CLOSE = 8;

// Edit distance where swapping two neighboring letters counts once ("Pheonix").
function typoDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// For a phrase that is no name in the lists: the names it could be. Either it
// is some of the words of a longer name ("Pittsburg" in "West Pittsburg") or
// it is one or two typos from a name ("Pittsburgh"). These are candidates for
// the person to confirm, not an answer; an empty list means nothing is close.
export function closePlaces(q: string, state?: string): PlaceHit[] {
  index ??= build();
  const { key, wantsTownship } = placePhrase(q);
  if (key.length < 4) return [];
  const usable = (list: PlaceHit[]) => pick(list, state, wantsTownship).filter((h) => h.kind !== "township" || wantsTownship);
  const allow = key.length >= 7 ? 2 : 1;
  const partial: PlaceHit[] = [];
  let best = allow + 1;
  let near: PlaceHit[] = [];
  for (const [k, list] of index) {
    if (` ${k} `.includes(` ${key} `)) {
      partial.push(...usable(list));
      continue;
    }
    if (Math.abs(k.length - key.length) > allow || k[0] !== key[0]) continue;
    const d = typoDistance(key, k);
    if (d > best || d > allow) continue;
    const hits = usable(list);
    if (!hits.length) continue;
    if (d < best) {
      best = d;
      near = [];
    }
    near.push(...hits);
  }
  const out = new Map<string, PlaceHit>();
  for (const h of [...near, ...partial]) out.set(`${h.name}|${h.state}|${h.county_fips}`, h);
  const names = new Set([...out.values()].map((h) => `${h.name}|${h.state}`));
  return names.size <= MAX_CLOSE ? [...out.values()] : [];
}

// "Reno, NV" and "Reno, Nevada" → the place and the state. A comma is required:
// "Port Washington" is a city, not a port in Washington.
export function splitState(q: string, stateNames: Record<string, string>): { q: string; state?: string } {
  const m = q.match(/^(.+),\s*([A-Za-z. ]+)$/);
  if (!m) return { q };
  const tail = fold(m[2]);
  const abbr = Object.keys(stateNames).find((a) => a.toLowerCase() === tail || fold(stateNames[a]) === tail);
  return abbr ? { q: m[1].trim(), state: abbr } : { q };
}

// Whether a county label on the roster is a real county of that state. ICE's
// file has blanks, "#NA" and counties that no longer exist.
export function isCounty(label: string | null | undefined, state: string): boolean {
  return !!label && findPlaces(label, state).some((h) => h.kind === "county");
}
