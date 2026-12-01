#!/usr/bin/env node
// Builds src/data/places.json: which county every U.S. city, town, CDP and
// active township is in, from the Census Bureau's 2020 code lists. search_agencies
// uses it to turn a city name into its county, since most 287(g) agreements are
// held by a county sheriff rather than a city department.
//
//   node scripts/build-places.mjs            # downloads the three Census files
//   node scripts/build-places.mjs --from DIR # reads them from DIR instead
//
// The lists change once a decade, so the output is committed; rerun this only
// for a new Census vintage.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "https://www2.census.gov/geo/docs/reference/codes2020";
const FILES = { places: "national_place_by_county2020.txt", cousubs: "national_cousub2020.txt", counties: "national_county2020.txt" };
const from = process.argv.includes("--from") ? resolve(process.argv[process.argv.indexOf("--from") + 1]) : null;
const LOCAL = { places: "place_by_county.txt", cousubs: "cousub.txt", counties: "county.txt" };

async function rows(kind) {
  const text = from ? readFileSync(join(from, LOCAL[kind]), "utf8") : await (await fetch(`${BASE}/${FILES[kind]}`)).text();
  const [head, ...lines] = text.trim().split(/\r?\n/);
  const cols = head.split("|");
  return lines.map((l) => Object.fromEntries(l.split("|").map((v, i) => [cols[i], v.trim()])));
}

const counties = {};
for (const r of await rows("counties")) counties[r.STATEFP + r.COUNTYFP] = { n: r.COUNTYNAME, s: r.STATE, p: new Set(), t: new Set() };

// Every incorporated place and census-designated place, once per county it is in.
// A name carried by two different places in one state ("Reno city" twice in
// Texas) is listed under shared, so a lookup can tell one city that spans
// counties from two cities that share a name.
const ids = new Map();
for (const r of await rows("places")) {
  counties[r.STATEFP + r.COUNTYFP]?.p.add(r.PLACENAME);
  const key = `${r.STATE}|${r.PLACENAME}`;
  ids.set(key, (ids.get(key) ?? new Set()).add(r.PLACEFP));
}
const shared = {};
for (const [key, fps] of ids) {
  if (fps.size < 2) continue;
  const [state, name] = key.split("|");
  (shared[state] ??= []).push(name);
}

// County subdivisions that are working governments (class T1, active): the
// towns of New England and New York and the townships of the Northeast and
// Midwest. Statistical subdivisions (CCDs) and ones that duplicate a place are left out.
for (const r of await rows("cousubs")) if (r.CLASSFP === "T1" && r.FUNCSTAT === "A") counties[r.STATEFP + r.COUNTYFP]?.t.add(r.COUSUBNAME);

const out = {
  source: {
    title: "U.S. Census Bureau 2020 code lists: places by county, county subdivisions and counties",
    url: "https://www.census.gov/library/reference/code-lists/ansi.html",
    publisher: "U.S. Census Bureau",
    vintage: "2020",
  },
  shared: Object.fromEntries(Object.entries(shared).sort(([a], [b]) => a.localeCompare(b)).map(([st, names]) => [st, names.sort()])),
  counties: Object.fromEntries(
    Object.entries(counties)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([fips, c]) => [fips, { n: c.n, s: c.s, ...(c.p.size ? { p: [...c.p].sort() } : {}), ...(c.t.size ? { t: [...c.t].sort() } : {}) }]),
  ),
};

const dest = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "data", "places.json");
mkdirSync(dirname(dest), { recursive: true });
writeFileSync(dest, JSON.stringify(out) + "\n");
const n = Object.values(out.counties);
console.log(`${n.length} counties, ${n.reduce((s, c) => s + (c.p?.length ?? 0), 0)} place-county pairs, ${n.reduce((s, c) => s + (c.t?.length ?? 0), 0)} townships → ${dest}`);
