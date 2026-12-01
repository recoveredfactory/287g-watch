#!/usr/bin/env tsx
/**
 * Throwaway analysis behind docs/AGENCY_MATCHING.md: what the Deportation Data
 * Project detainer and arrest tables can and can't say, and what the PR #281
 * name matcher actually did. Not part of the pipeline.
 *
 *   pnpm -F pipeline exec tsx scratch/ddp-analysis.ts [section ...]
 *
 * Needs packages/web/static/data/dist/agency_index.json (run `pnpm pipeline`)
 * and downloads the two parquet files into packages/pipeline/.cache/ddp/.
 * Sections: reproduce states filters florida dups facilities agencies
 * before ori crosswalk patrol encounters
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { stringify as yamlStringify } from "yaml";
import { editDistance } from "../lib/editDistance";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CACHE = resolve(__dirname, "../.cache/ddp");
const DIST = resolve(__dirname, "../../web/static/data/dist");
const BASE = "https://media.githubusercontent.com/media/deportationdata/ice/main/data";

type Agency = {
  slug: string; name: string; state: string; agency_type: string;
  primary_model: string; county: string | null; ori: string | null;
  signed_date: string | null; terminated_date: string | null;
};
type Det = {
  tod_final_program: string | null; apprehension_method: string | null;
  facility_state: string | null; detention_facility: string | null;
  detention_facility_code: string | null; facility_city: string | null;
  facility_aor: string | null; detainer_prepare_date: Date | null;
  apprehension_date: Date | null; detainer_lift_reason: string | null;
  duplicate_drop_row: boolean | null;
};
type Arr = {
  apprehension_method: string | null; final_program: string | null;
  final_program_group: string | null; event_landmark: string | null;
  apprehension_state_filled_in: string | null; apprehension_aor: string | null;
  apprehension_date: Date | null; duplicate_drop_row: boolean | null;
};

const STATE_ABBR: Record<string, string> = {
  ALABAMA: "AL", ALASKA: "AK", ARIZONA: "AZ", ARKANSAS: "AR", CALIFORNIA: "CA",
  COLORADO: "CO", CONNECTICUT: "CT", DELAWARE: "DE", FLORIDA: "FL", GEORGIA: "GA",
  HAWAII: "HI", IDAHO: "ID", ILLINOIS: "IL", INDIANA: "IN", IOWA: "IA",
  KANSAS: "KS", KENTUCKY: "KY", LOUISIANA: "LA", MAINE: "ME", MARYLAND: "MD",
  MASSACHUSETTS: "MA", MICHIGAN: "MI", MINNESOTA: "MN", MISSISSIPPI: "MS",
  MISSOURI: "MO", MONTANA: "MT", NEBRASKA: "NE", NEVADA: "NV",
  "NEW HAMPSHIRE": "NH", "NEW JERSEY": "NJ", "NEW MEXICO": "NM", "NEW YORK": "NY",
  "NORTH CAROLINA": "NC", "NORTH DAKOTA": "ND", OHIO: "OH", OKLAHOMA: "OK",
  OREGON: "OR", PENNSYLVANIA: "PA", "RHODE ISLAND": "RI", "SOUTH CAROLINA": "SC",
  "SOUTH DAKOTA": "SD", TENNESSEE: "TN", TEXAS: "TX", UTAH: "UT",
  VERMONT: "VT", VIRGINIA: "VA", WASHINGTON: "WA", "WEST VIRGINIA": "WV",
  WISCONSIN: "WI", WYOMING: "WY", "DISTRICT OF COLUMBIA": "DC",
};
const abbr = (s: string | null) => (s ? STATE_ABBR[s.toUpperCase().trim()] ?? null : null);

// ── matchers, copied verbatim from build-detainer-stats.ts / build-arrest-stats.ts ──
const FILLER = new Set([
  "sheriff", "sheriffs", "office", "department", "dept", "jail", "detention", "center",
  "det", "cen", "facility", "correctional", "the", "of", "and",
]);
function tokens(name: string): string {
  return name.toLowerCase().replace(/'s\b/g, "").replace(/[.',/]/g, " ").replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/).map((w) => (w === "co" ? "county" : w)).filter((w) => w && !FILLER.has(w))
    .sort().filter((w, i, ws) => w !== ws[i - 1]).join(" ");
}
const NOISE_LANDMARK = /general area|non-specific|at large|do not use|^ero\b|sub-office|staging|holdroom/i;
const LOOKS_LIKE_AGENCY = /sheriff|police|jail|correctional|detention|dept|department|287\s*\(?g\)?/i;
const cleanLandmark = (raw: string) => raw.replace(/^287\s*\(?g\)?[\s-]+/i, "").trim();

let ALL: Agency[] = [];
const keyCache = new Map<string, string>();
const keyOf = (a: Agency) => {
  let k = keyCache.get(a.slug);
  if (k === undefined) keyCache.set(a.slug, (k = tokens(a.name)));
  return k;
};
function matchAgency(text: string, st: string): { agency: Agency | null; best?: Agency; why?: string } {
  const inState = ALL.filter((a) => a.state === st);
  const target = tokens(text);
  if (!inState.length || !target) return { agency: null, why: "no tokens or no roster in state" };
  let best: Agency | null = null, bd = Infinity, sd = Infinity;
  for (const a of inState) {
    const d = editDistance(target, keyOf(a));
    if (d < bd) { sd = bd; bd = d; best = a; } else if (d < sd) sd = d;
  }
  if (!best) return { agency: null };
  const rel = bd / Math.max(target.length, 1);
  if (rel <= 0.15 && sd - bd > 1) return { agency: best };
  return { agency: null, best, why: rel > 0.15 ? `too far (${rel.toFixed(2)})` : "near-tie" };
}

// ── loading ──
async function file(name: string): Promise<ArrayBuffer> {
  mkdirSync(CACHE, { recursive: true });
  const p = resolve(CACHE, `${name}.parquet`);
  if (!existsSync(p)) {
    const res = await fetch(`${BASE}/${name}.parquet`);
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    writeFileSync(p, Buffer.from(await res.arrayBuffer()));
  }
  const b = readFileSync(p);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}
let detCache: Det[] | null = null, arrCache: Arr[] | null = null;
async function detainers(): Promise<Det[]> {
  return (detCache ??= (await parquetReadObjects({
    file: await file("detainers-latest"), compressors,
    columns: ["tod_final_program", "apprehension_method", "facility_state", "detention_facility",
      "detention_facility_code", "facility_city", "facility_aor", "detainer_prepare_date",
      "apprehension_date", "detainer_lift_reason", "duplicate_drop_row"],
  })) as Det[]);
}
async function arrests(): Promise<Arr[]> {
  return (arrCache ??= (await parquetReadObjects({
    file: await file("arrests-latest"), compressors,
    columns: ["apprehension_method", "final_program", "final_program_group", "event_landmark",
      "apprehension_state_filled_in", "apprehension_aor", "apprehension_date", "duplicate_drop_row"],
  })) as Arr[]);
}
const is287Det = (r: Det) => /287\s*g/i.test(r.tod_final_program ?? "");
const is287DetMethod = (r: Det) => r.apprehension_method === "287(g) Program";
const is287Arr = (r: Arr) => r.apprehension_method === "287(g) Program";
const is287ArrFinal = (r: Arr) => /287\s*g/i.test(r.final_program ?? "");

const count = <T,>(rows: T[], key: (r: T) => string) => {
  const m = new Map<string, number>();
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
  return m;
};
const top = (m: Map<string, number>, n = 20) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n);
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : "n/a");
const ym = (d: Date | null) => (d ? d.toISOString().slice(0, 7) : "unknown");
const h = (s: string) => console.log(`\n${"=".repeat(8)} ${s}`);
const fmt = (n: number) => n.toLocaleString("en-US");

// Matcher results shared by several sections.
type DetMatch = { row: Det; st: string | null; agency: Agency | null };
async function matchedDetainers(): Promise<DetMatch[]> {
  const rows = (await detainers()).filter(is287Det);
  return rows.map((row) => {
    const st = abbr(row.facility_state);
    const agency = st && row.detention_facility ? matchAgency(row.detention_facility, st).agency : null;
    return { row, st, agency };
  });
}
type ArrMatch = { row: Arr; st: string | null; agency: Agency | null; eligible: boolean };
async function matchedArrests(): Promise<ArrMatch[]> {
  const rows = (await arrests()).filter(is287Arr);
  return rows.map((row) => {
    const st = abbr(row.apprehension_state_filled_in);
    const lm = row.event_landmark;
    const eligible = !!lm && !NOISE_LANDMARK.test(lm) && LOOKS_LIKE_AGENCY.test(lm);
    const agency = eligible && st ? matchAgency(cleanLandmark(lm!), st).agency : null;
    return { row, st, agency, eligible };
  });
}

const sections: Record<string, () => Promise<void>> = {
  async reproduce() {
    h("reproduce the PR's headline numbers");
    const d = await matchedDetainers();
    const dm = d.filter((x) => x.agency);
    console.log(`detainers 287(g)-tagged: ${fmt(d.length)} (PR: 22,622)`);
    console.log(`detainers matched: ${fmt(dm.length)} = ${pct(dm.length, d.length)} to ${new Set(dm.map((x) => x.agency!.slug)).size} agencies (PR: 15,492, 181)`);
    const a = await matchedArrests();
    const am = a.filter((x) => x.agency);
    console.log(`arrests 287(g): ${fmt(a.length)} (PR: 53,219)`);
    console.log(`arrests matched: ${fmt(am.length)} = ${pct(am.length, a.length)} to ${new Set(am.map((x) => x.agency!.slug)).size} agencies (PR: 980, 114)`);
    console.log(`arrests: no landmark ${fmt(a.filter((x) => !x.row.event_landmark).length)}, noise/not agency-like ${fmt(a.filter((x) => x.row.event_landmark && !x.eligible).length)}, eligible but unmatched ${fmt(a.filter((x) => x.eligible && !x.agency).length)}`);
    console.log("matched detainers by agency type / primary model:");
    for (const [k, v] of top(count(dm, (x) => `${x.agency!.agency_type} / ${x.agency!.primary_model}`))) console.log(`  ${k}: ${fmt(v)}`);
  },

  async states() {
    h("state level: raw state-field count vs the PR's sum-of-matched-agencies");
    const d = await matchedDetainers(), a = await matchedArrests();
    const dRaw = count(d, (x) => x.st ?? "??"), dM = count(d.filter((x) => x.agency), (x) => x.st ?? "??");
    const aRaw = count(a, (x) => x.st ?? "??"), aM = count(a.filter((x) => x.agency), (x) => x.st ?? "??");
    console.log(`null/unmapped state: detainers ${dRaw.get("??") ?? 0}, arrests ${aRaw.get("??") ?? 0}`);
    console.log("state | detainers raw / matched | arrests raw / matched");
    const states = new Set([...dRaw.keys(), ...aRaw.keys()]);
    for (const s of [...states].filter((s) => s !== "??").sort((x, y) => (aRaw.get(y) ?? 0) - (aRaw.get(x) ?? 0))) {
      console.log(`${s} | ${fmt(dRaw.get(s) ?? 0)} / ${fmt(dM.get(s) ?? 0)} | ${fmt(aRaw.get(s) ?? 0)} / ${fmt(aM.get(s) ?? 0)}`);
    }
    const sum = (m: Map<string, number>) => [...m.values()].reduce((x, y) => x + y, 0);
    console.log(`TOTAL detainers raw ${fmt(sum(dRaw))} matched ${fmt(sum(dM))}; arrests raw ${fmt(sum(aRaw))} matched ${fmt(sum(aM))}`);
  },

  async filters() {
    h("what counts as 287(g): the filters disagree");
    const det = await detainers();
    console.log("detainers: tod_final_program values containing 287g:", top(count(det.filter(is287Det), (r) => r.tod_final_program ?? "null")));
    console.log("detainers: apprehension_method values for tod-tagged rows:", top(count(det.filter(is287Det), (r) => r.apprehension_method ?? "null"), 8));
    const inT = det.filter(is287Det).length, inM = det.filter(is287DetMethod).length, both = det.filter((r) => is287Det(r) && is287DetMethod(r)).length;
    console.log(`detainers: tod-only ${fmt(inT - both)}, method-only ${fmt(inM - both)}, both ${fmt(both)}`);
    const arr = await arrests();
    console.log("arrests: final_program values:", top(count(arr.filter(is287ArrFinal), (r) => r.final_program ?? "null")));
    console.log("arrests: final_program_group where final_program is 287g:", top(count(arr.filter(is287ArrFinal), (r) => r.final_program_group ?? "null"), 5));
    console.log("arrests: final_program for apprehension_method=287(g) rows:", top(count(arr.filter(is287Arr), (r) => r.final_program ?? "null"), 12));
    const aM = arr.filter(is287Arr).length, aF = arr.filter(is287ArrFinal).length, aB = arr.filter((r) => is287Arr(r) && is287ArrFinal(r)).length;
    console.log(`arrests: method-only ${fmt(aM - aB)}, final_program-only ${fmt(aF - aB)}, both ${fmt(aB)}`);
    console.log("arrests: method-only rows by year:", top(count(arr.filter((r) => is287Arr(r) && !is287ArrFinal(r)), (r) => String(r.apprehension_date?.getUTCFullYear())), 8));
    console.log("arrests: both rows by year:", top(count(arr.filter((r) => is287Arr(r) && is287ArrFinal(r)), (r) => String(r.apprehension_date?.getUTCFullYear())), 8));
    console.log("arrests: method-only rows by state:", top(count(arr.filter((r) => is287Arr(r) && !is287ArrFinal(r)), (r) => abbr(r.apprehension_state_filled_in) ?? "??"), 8));
  },

  async florida() {
    h("Florida by month, 2025-26, under each 287(g) definition");
    const det = (await detainers()).filter((r) => abbr(r.facility_state) === "FL");
    const arr = (await arrests()).filter((r) => abbr(r.apprehension_state_filled_in) === "FL");
    const months = new Set<string>();
    const dT = count(det.filter(is287Det), (r) => ym(r.detainer_prepare_date));
    const dM = count(det.filter(is287DetMethod), (r) => ym(r.detainer_prepare_date));
    const aM = count(arr.filter(is287Arr), (r) => ym(r.apprehension_date));
    const aF = count(arr.filter(is287ArrFinal), (r) => ym(r.apprehension_date));
    for (const m of [dT, dM, aM, aF]) for (const k of m.keys()) if (k >= "2025-01") months.add(k);
    console.log("month | det tod_final_program | det apprehension_method | arr apprehension_method | arr final_program");
    for (const k of [...months].sort()) console.log(`${k} | ${dT.get(k) ?? 0} | ${dM.get(k) ?? 0} | ${aM.get(k) ?? 0} | ${aF.get(k) ?? 0}`);
  },

  async dups() {
    h("duplicate_drop_row");
    const d = (await detainers()).filter(is287Det), a = (await arrests()).filter(is287Arr);
    const stat = (rows: { duplicate_drop_row: boolean | null }[], label: string) =>
      console.log(`${label}: ${fmt(rows.length)} rows, ${fmt(rows.filter((r) => r.duplicate_drop_row).length)} flagged (${pct(rows.filter((r) => r.duplicate_drop_row).length, rows.length)}), null ${rows.filter((r) => r.duplicate_drop_row == null).length}`);
    stat(d, "detainers 287(g)"); stat(a, "arrests 287(g)");
    for (const st of ["FL", "PA", "TX", "GA"]) {
      stat(d.filter((r) => abbr(r.facility_state) === st), `detainers ${st}`);
      stat(a.filter((r) => abbr(r.apprehension_state_filled_in) === st), `arrests ${st}`);
    }
    stat(d.filter((r) => /DUVAL\/JACKSONVILLE/i.test(r.detention_facility ?? "")), "detainers Duval/Jacksonville Jail");
  },

  async facilities() {
    h("287(g) detainer volume by facility: how concentrated is it?");
    const d = await matchedDetainers();
    const by = new Map<string, { n: number; st: string; fac: string; code: string | null; agency: Agency | null }>();
    for (const x of d) {
      const k = `${x.st ?? "??"}|${x.row.detention_facility ?? "(none)"}`;
      const e = by.get(k) ?? { n: 0, st: x.st ?? "??", fac: x.row.detention_facility ?? "(none)", code: x.row.detention_facility_code, agency: x.agency };
      e.n++; by.set(k, e);
    }
    const list = [...by.values()].sort((a, b) => b.n - a.n);
    console.log(`distinct facilities: ${list.length}; rows ${fmt(d.length)}`);
    let cum = 0, i = 0;
    for (const target of [0.5, 0.8, 0.9, 0.95, 0.99]) {
      while (i < list.length && cum / d.length < target) cum += list[i++].n;
      console.log(`  ${(target * 100).toFixed(0)}% of rows covered by the top ${i} facilities`);
    }
    console.log("top 60 facilities: rows | state | facility | code | PR matched agency");
    for (const f of list.slice(0, 60)) console.log(`${f.n} | ${f.st} | ${f.fac} | ${f.code ?? ""} | ${f.agency ? `${f.agency.name} (${f.agency.primary_model})` : "-"}`);
    writeFileSync(resolve(CACHE, "facilities.json"), JSON.stringify(list, null, 1));
  },

  async agencies() {
    h("Florida's roster agencies vs detainers (PR matcher)");
    const d = await matchedDetainers();
    const fl = ALL.filter((a) => a.state === "FL" && !a.terminated_date);
    const got = count(d.filter((x) => x.agency && x.st === "FL"), (x) => x.agency!.slug);
    console.log(`FL active roster agencies: ${fl.length}; with >=1 matched detainer: ${fl.filter((a) => got.has(a.slug)).length}`);
    console.log("by type / model: [agencies, with detainers, detainer rows]");
    const g = new Map<string, [number, number, number]>();
    for (const a of fl) {
      const k = `${a.agency_type} / ${a.primary_model}`;
      const e = g.get(k) ?? [0, 0, 0];
      e[0]++; if (got.has(a.slug)) { e[1]++; e[2] += got.get(a.slug)!; } g.set(k, e);
    }
    for (const [k, v] of [...g].sort((a, b) => b[1][2] - a[1][2])) console.log(`  ${k}: ${v.join(", ")}`);
    console.log("jail-model FL agencies and their matched detainers:");
    for (const a of fl.filter((x) => x.primary_model === "Jail Enforcement Model")) console.log(`  ${a.name} (${a.agency_type}, ori ${a.ori}): ${got.get(a.slug) ?? 0}`);
    const jax = d.filter((x) => /DUVAL\/JACKSONVILLE/i.test(x.row.detention_facility ?? ""));
    const m = matchAgency("DUVAL/JACKSONVILLE JAIL", "FL");
    console.log(`Duval/Jacksonville Jail: ${fmt(jax.length)} rows; matcher -> ${m.agency?.name ?? "none"}; nearest ${m.best?.name} (${m.why})`);
  },

  async before() {
    h("share of matched detainers dated before the matched agency's signed_date");
    const d = (await matchedDetainers()).filter((x) => x.agency && x.row.detainer_prepare_date);
    let before = 0, noDate = 0;
    const per = new Map<string, { name: string; n: number; before: number; signed: string }>();
    for (const x of d) {
      const a = x.agency!;
      if (!a.signed_date) { noDate++; continue; }
      const isBefore = x.row.detainer_prepare_date! < new Date(a.signed_date);
      if (isBefore) before++;
      const e = per.get(a.slug) ?? { name: a.name, n: 0, before: 0, signed: a.signed_date };
      e.n++; if (isBefore) e.before++; per.set(a.slug, e);
    }
    console.log(`matched with a prepare date: ${fmt(d.length)}; agency has no signed_date: ${noDate}; dated before signing: ${fmt(before)} (${pct(before, d.length - noDate)})`);
    console.log("agencies with the most pre-signing detainers: name | signed | before / total");
    for (const e of [...per.values()].sort((a, b) => b.before - a.before).slice(0, 15)) console.log(`${e.name} | ${e.signed} | ${e.before} / ${e.n}`);
  },

  async ori() {
    h("jail to operator: name matcher vs a county link (roster county, ORI sharing)");
    const list = JSON.parse(readFileSync(resolve(CACHE, "facilities.json"), "utf8")) as { n: number; st: string; fac: string; agency: Agency | null }[];
    const total = list.reduce((s, f) => s + f.n, 0);
    const oriCount = count(ALL.filter((a) => a.ori && !a.terminated_date), (a) => a.ori!);
    console.log(`roster ORIs shared by >1 active agency: ${[...oriCount.values()].filter((v) => v > 1).length}`);
    let resolved = 0, ambiguous = 0, none = 0, nonCounty = 0, rowsRes = 0, rowsAmb = 0, rowsNone = 0, rowsNon = 0, nameAgree = 0, nameDisagree = 0, nameOnly = 0;
    const show: string[] = [];
    for (const f of list.slice(0, 120)) {
      const m = /([A-Za-z.' -]+?)\s+(COUNTY|CO\b|PARISH)/i.exec(f.fac.replace(/^[A-Z]{2,3}-/, ""));
      const county = m?.[1].trim().toLowerCase().replace(/^(st\.?|saint)\s/, "st ");
      if (!county) { nonCounty++; rowsNon += f.n; show.push(`NO-COUNTY ${f.n} ${f.st} ${f.fac} | name-match: ${f.agency?.name ?? "-"}`); continue; }
      const cands = ALL.filter((a) => a.state === f.st && !a.terminated_date && a.agency_type === "County" && (a.county ?? "").toLowerCase().replace(/ (county|parish)$/, "").replace(/^(st\.?|saint)\s/, "st ") === county);
      const jail = cands.filter((a) => a.primary_model === "Jail Enforcement Model");
      const pick = jail.length ? jail : cands;
      if (pick.length === 1) {
        resolved++; rowsRes += f.n;
        if (f.agency) (f.agency.slug === pick[0].slug ? nameAgree++ : nameDisagree++); else nameOnly++;
        if (!f.agency) show.push(`COUNTY-ONLY ${f.n} ${f.st} ${f.fac} -> ${pick[0].name} (${pick[0].primary_model})`);
        else if (f.agency.slug !== pick[0].slug) show.push(`DISAGREE ${f.n} ${f.st} ${f.fac}: name=${f.agency.name} county=${pick[0].name}`);
      } else if (pick.length > 1) { ambiguous++; rowsAmb += f.n; show.push(`AMBIGUOUS ${f.n} ${f.st} ${f.fac} -> ${pick.map((a) => a.name).join(" / ")}`); }
      else { none++; rowsNone += f.n; show.push(`NO-ROSTER ${f.n} ${f.st} ${f.fac} (${county})`); }
    }
    console.log(`top 120 facilities (${fmt(list.slice(0, 120).reduce((s, f) => s + f.n, 0))} of ${fmt(total)} rows): county link resolves ${resolved} facilities / ${fmt(rowsRes)} rows; ambiguous ${ambiguous} / ${fmt(rowsAmb)}; no roster county agency ${none} / ${fmt(rowsNone)}; no county in name ${nonCounty} / ${fmt(rowsNon)}`);
    console.log(`of the resolved: name matcher agrees ${nameAgree}, disagrees ${nameDisagree}, found nothing ${nameOnly}`);
    show.forEach((s) => console.log("  " + s));
  },

  async crosswalk() {
    h("draft jail_agency_crosswalk.yaml for the top 100 facilities");
    const list = JSON.parse(readFileSync(resolve(CACHE, "facilities.json"), "utf8")) as { n: number; st: string; fac: string; code: string | null; agency: Agency | null }[];
    const norm = (c: string) => c.toLowerCase().replace(/ (county|parish)$/, "").replace(/^(st\.?|saint)\s/, "st ");
    const isSheriffLike = (a: Agency) => /sheriff|corrections|detention|jail/i.test(a.name) && !/constable|attorney/i.test(a.name);
    const stateDoc = (st: string) => ALL.find((a) => a.state === st && !a.terminated_date && /^[a-z .]+ department of corrections?$/i.test(a.name));
    const entries: Record<string, unknown>[] = [];
    const unresolved: string[] = [];
    for (const f of list.slice(0, 100)) {
      const county = /([A-Za-z.' -]+?)\s+(COUNTY|CO\b|PARISH)/i.exec(f.fac.replace(/^[A-Z]{2,3}-/, ""))?.[1].trim().toLowerCase();
      const cands = county ? ALL.filter((a) => a.state === f.st && a.agency_type === "County" && isSheriffLike(a) && norm(a.county ?? "") === norm(county)) : [];
      const live = cands.filter((a) => !a.terminated_date);
      const pool = live.length ? live : cands;
      const jail = pool.filter((a) => a.primary_model === "Jail Enforcement Model");
      const countyPick = (jail.length ? jail : pool).length === 1 ? (jail.length ? jail : pool)[0] : null;
      let pick: Agency | null = null, evidence = "";
      if (f.agency && countyPick && f.agency.slug === countyPick.slug) { pick = f.agency; evidence = "name matcher and county link agree"; }
      else if (f.agency && !countyPick) { pick = f.agency; evidence = "name matcher only"; }
      else if (!f.agency && countyPick) { pick = countyPick; evidence = "county link only (name matcher found nothing)"; }
      else if (f.agency && countyPick) { pick = f.agency; evidence = `name matcher (${f.agency.name}) and county link (${countyPick.name}) DISAGREE`; }
      if (pick && /police/i.test(f.fac) && /sheriff/i.test(pick.name)) pick = null;
      if (!pick && /DUVAL\/JACKSONVILLE/i.test(f.fac)) { pick = ALL.find((a) => a.slug === "jacksonville-sheriffs-office-fl") ?? null; evidence = "consolidated city-county: Jacksonville Sheriff's Office runs the Duval jail"; }
      if (!pick && /correction|prison|\bdoc\b|aspc|adoc|dpt corr|\bmci\b|ncci|treatment center|diag/i.test(f.fac)) { pick = stateDoc(f.st) ?? null; if (pick) evidence = "state prison: run by the state department of corrections"; }
      if (!pick) { unresolved.push(`${f.n} ${f.st} ${f.fac} [${f.code}]${cands.length ? ` ambiguous: ${cands.map((a) => a.name).join(" / ")}` : ""}`); continue; }
      entries.push({ code: f.code, facility: f.fac, state: f.st, agency: pick.slug, confirmed: false, rows: f.n, evidence });
    }
    const header = `# Which agency runs each jail that ICE names on a 287(g) detainer.
#
# DDP detainers name a facility, never the arresting agency (see docs/AGENCY_MATCHING.md),
# so the only agency-level claim we can support is "detainers sent to the jail this agency
# runs". Names are too different to match by machine (DUVAL/JACKSONVILLE JAIL runs under
# Jacksonville Sheriff's Office), so this table is reviewed by hand.
#
# build-detainer-stats.ts uses an entry only when \`confirmed: true\`. Review each row against
# the facility and the agency (the sheriff's own site or the roster), then flip the flag.
# \`rows\` is the facility's 287(g) detainer count and \`evidence\` is how the proposal was made.
#
# Facilities with no proposal (federal facilities, regional jails, ambiguous counties):
${unresolved.map((u) => "#   " + u).join("\n")}
`;
    // A draft beside the cache, never over data/jail_agency_crosswalk.yaml: that file
    // holds the human sign-offs, and every row here starts unconfirmed.
    const draft = resolve(CACHE, "jail_agency_crosswalk.draft.yaml");
    writeFileSync(draft, header + "\n" + yamlStringify(entries, { lineWidth: 0 }));
    console.log(`wrote ${entries.length} proposed entries, ${unresolved.length} unresolved, to ${draft}; merge by hand`);
    const by = count(entries as { evidence: string }[], (e) => e.evidence.replace(/\(.*\)/, ""));
    console.log(top(by, 12));
    console.log("rows covered by proposals:", fmt(entries.reduce((s, e) => s + (e.rows as number), 0)), "of", fmt(list.reduce((s, f) => s + f.n, 0)));
    unresolved.forEach((u) => console.log("  unresolved: " + u));
  },

  async patrol() {
    h("highway patrol / state agency arrests");
    const a = await matchedArrests();
    const pat = a.filter((x) => /patrol|trooper|\bfhp\b|state police|dps\b/i.test(x.row.event_landmark ?? ""));
    console.log(`287(g) arrests whose landmark mentions patrol/trooper/FHP/state police/DPS: ${pat.length}`);
    for (const [k, v] of top(count(pat, (x) => `${x.st} | ${x.row.event_landmark} | -> ${x.agency?.name ?? "unmatched"} | eligible=${x.eligible}`), 15)) console.log(`  ${v} | ${k}`);
    const d = (await detainers()).filter(is287Det);
    const dp = d.filter((r) => /patrol|trooper|state police/i.test(r.detention_facility ?? ""));
    console.log(`287(g) detainers at a facility named patrol/trooper: ${dp.length} (state patrols don't run jails; detainers name the jail)`);
    const am = a.filter((x) => x.agency);
    const jailLike = am.filter((x) => /jail|detention|correctional/i.test(x.row.event_landmark ?? ""));
    console.log(`matched arrests whose landmark is a jail/detention center (booking site, not the arresting agency): ${jailLike.length} of ${am.length} (${pct(jailLike.length, am.length)})`);
    console.log("matched arrests by agency type:", top(count(am, (x) => `${x.agency!.agency_type} / ${x.agency!.primary_model}`), 6));
    console.log("roster state-police / patrol agencies:", ALL.filter((x) => /state police|highway patrol|state patrol|department of public safety/i.test(x.name)).map((x) => `${x.state} ${x.name} (${x.primary_model}${x.terminated_date ? ", terminated" : ""})`));
    console.log("FL arrest landmarks in 287(g) rows, top 15 (what the source says about where):", top(count(a.filter((x) => x.st === "FL"), (x) => x.row.event_landmark ?? "(none)"), 15));
  },

  async encounters() {
    h("does DDP have an encounters parquet?");
    for (const f of ["encounters-latest", "detention-stays-latest", "detention-stints-latest"]) {
      const res = await fetch(`${BASE}/${f}.parquet`, { method: "HEAD" });
      console.log(`${f}.parquet: HTTP ${res.status}${res.headers.get("content-length") ? `, ${res.headers.get("content-length")} bytes` : ""}`);
    }
  },
};

async function main() {
  const agencies: Agency[] = JSON.parse(readFileSync(resolve(DIST, "agency_index.json"), "utf8"));
  const terminated: Agency[] = JSON.parse(readFileSync(resolve(DIST, "terminated_agencies.json"), "utf8"));
  ALL = [...agencies, ...terminated];
  const wanted = process.argv.slice(2);
  for (const name of wanted.length ? wanted : Object.keys(sections)) {
    if (!sections[name]) throw new Error(`unknown section ${name}`);
    await sections[name]();
  }
}
main();
