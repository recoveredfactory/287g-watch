#!/usr/bin/env node
// Builds packages/shared/src/data/zip-lookup.json: for every ZIP code area, its
// counties and incorporated cities, with the share of the ZIP's land in each,
// from the Census Bureau's 2020 ZCTA relationship files (#438). search_agencies
// turns a ZIP into the agencies that police it. The site serves the file as
// zip_lookup.json (copy-static-data.mjs) and the server fetches it on first use,
// since bundled it would add to every cold start.
//
//   node scripts/build-zips.mjs            # downloads the two Census files
//   node scripts/build-zips.mjs --from DIR # reads them from DIR instead
//
// The files change once a decade; the output is committed.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520";
const FILES = { counties: "tab20_zcta520_county20_natl.txt", places: "tab20_zcta520_place20_natl.txt" };
const from = process.argv.includes("--from") ? resolve(process.argv[process.argv.indexOf("--from") + 1]) : null;
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../../shared/src/data/zip-lookup.json");
// Below this share of a ZIP's land, a county or city is a sliver, not a place the ZIP is in.
const MIN_SHARE = 1;

async function rows(kind) {
  const text = from ? readFileSync(join(from, FILES[kind]), "utf8") : await (await fetch(`${BASE}/${FILES[kind]}`)).text();
  const [head, ...lines] = text.replace(/^﻿/, "").trim().split(/\r?\n/);
  const cols = head.split("|");
  return lines.map((l) => Object.fromEntries(l.split("|").map((v, i) => [cols[i], v.trim()])));
}

const land = new Map();
const counties = new Map();
for (const r of await rows("counties")) {
  const z = r.GEOID_ZCTA5_20;
  const part = Number(r.AREALAND_PART);
  if (!z || !(part > 0)) continue;
  land.set(z, Number(r.AREALAND_ZCTA5_20));
  counties.set(z, [...(counties.get(z) ?? []), [r.GEOID_COUNTY_20, part]]);
}
const cities = new Map();
for (const r of await rows("places")) {
  const z = r.GEOID_ZCTA5_20;
  const part = Number(r.AREALAND_PART);
  // C classes are incorporated places, the ones with their own police; CDPs are policed by the county.
  if (!z || !(part > 0) || !r.CLASSFP_PLACE_20.startsWith("C")) continue;
  const name = r.NAMELSAD_PLACE_20.replace(/ (city|town|village|borough|municipality)$/, "");
  cities.set(z, [...(cities.get(z) ?? []), [name, part]]);
}

const share = (z, part) => Math.round((100 * part) / (land.get(z) || 1));
const keep = (z, list) => list.sort((a, b) => b[1] - a[1]).map(([k, part]) => [k, share(z, part)]).filter(([, s], i) => i === 0 || s >= MIN_SHARE);
const zips = {};
for (const z of [...counties.keys()].sort()) {
  const c = keep(z, counties.get(z));
  const p = keep(z, cities.get(z) ?? []).filter(([, s]) => s >= MIN_SHARE);
  zips[z] = p.length ? [c, p] : [c];
}
writeFileSync(OUT, JSON.stringify({ source: { title: "U.S. Census Bureau 2020 ZCTA relationship files: ZIP code areas to counties and places", url: "https://www.census.gov/geographies/reference-files/time-series/geo/relationship-files.2020.html", publisher: "U.S. Census Bureau", vintage: "2020" }, zips }) + "\n");
console.log(`build-zips: ${Object.keys(zips).length} ZIP areas → ${OUT}`);
