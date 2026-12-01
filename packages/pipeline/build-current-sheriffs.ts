#!/usr/bin/env tsx
/**
 * Reads the sheriff directories of state sheriffs' associations (Missouri's and
 * Mississippi's from the state's own lists, Kentucky's and Arkansas's from the
 * state associations of counties) and publishes
 * each county's current sheriff to static/data/dist/current_sheriffs.json, for
 * the MCP server's name search (#446). Covers South Carolina, West Virginia,
 * Tennessee, Florida, Georgia, Texas, Missouri, Oklahoma, Louisiana, Mississippi,
 * North Carolina, Alabama, Kentucky and Arkansas, and Kansas from a list copied by
 * hand into data/sheriffs_ks.tsv; each state is one reader in lib/sheriffs.ts.
 *
 * Every name is dated and credited to its directory. A state whose page cannot
 * be read, or reads short (lib/sheriffs.ts MIN_KEPT), keeps the names already
 * published, with a warning. The refresh job carries the live file down before
 * this runs. Never fails the job: this is an enrichment of name search only.
 *
 * Read weekly: a run within a week of the last read changes nothing, so the
 * associations' sites see a few requests a week, not two a day.
 *
 * Run: pnpm -F pipeline build:sheriffs            # weekly
 *      pnpm -F pipeline build:sheriffs --now      # read again regardless
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mergeState, READERS, type Sheriff } from './lib/sheriffs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const OUT = resolve(__dirname, '../web/static/data/dist/current_sheriffs.json')
// The Census county list the MCP server bundles; reused here so both agree on names and codes.
const PLACES = resolve(__dirname, '../mcp/src/data/places.json')
// Tennessee's robots.txt asks for ten seconds between requests; the same courtesy to every site.
const DELAY_MS = 10_000
const UA = '287(g) Watch data refresh (+https://287g.recoveredfactory.net)'

export type SheriffsFile = { built: string; fingerprint: string; states: Record<string, { title: string; publisher: string; url: string; retrieved: string; count: number }>; sheriffs: Sheriff[] }

// A PDF directory (Mississippi's) is read as pdftotext lays it out; the refresh job installs poppler.
function pdfText(bytes: ArrayBuffer): string {
  const file = join(mkdtempSync(join(tmpdir(), 'sheriffs-')), 'directory.pdf')
  writeFileSync(file, Buffer.from(bytes))
  return execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8', maxBuffer: 64 << 20 })
}

const key = (s: string) => s.toLowerCase().replace(/\bsaint\b/g, 'st').replace(/ county$/, '').replace(/[^a-z]/g, '')

async function main() {
  const counties = JSON.parse(readFileSync(PLACES, 'utf8')).counties as Record<string, { n: string; s: string }>
  const previous: SheriffsFile | null = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : null
  const today = new Date().toISOString().slice(0, 10)
  const WEEK = 7 * 86_400_000
  if (previous && !process.argv.includes('--now') && Date.now() - Date.parse(previous.built) < WEEK) {
    console.log(`sheriffs: last read ${previous.built}, under a week ago; left as it is`)
    return
  }
  const out: Sheriff[] = []
  const states: SheriffsFile['states'] = {}
  const lastAsked = new Map<string, number>()
  for (const [state, reader] of Object.entries(READERS)) {
    const before = (previous?.sheriffs ?? []).filter((s) => s.state === state)
    const keepBefore = (why: string) => {
      console.warn(`::warning title=Sheriffs ${state} not refreshed::${why}; ${before.length} names kept from the last read`)
      out.push(...before)
      if (previous?.states[state]) states[state] = previous.states[state]
    }
    let html = reader.file ? readFileSync(resolve(__dirname, reader.file), 'utf8') : ''
    let failed = ''
    for (const url of reader.file ? [] : (reader.pages ?? [reader.url])) {
      const host = new URL(url).host
      const wait = (lastAsked.get(host) ?? 0) + (reader.delayMs ?? DELAY_MS) - Date.now()
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      lastAsked.set(host, Date.now())
      try {
        const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        html += reader.pdf ? pdfText(await res.arrayBuffer()) : await res.text()
      } catch (e) {
        failed = `${url}: ${e instanceof Error ? e.message : e}`
        break
      }
    }
    if (failed) {
      keepBefore(failed)
      continue
    }
    const byKey = new Map(Object.entries(counties).filter(([, c]) => c.s === state).map(([fips, c]) => [key(c.n), { fips, name: c.n }]))
    const fresh: Sheriff[] = []
    const unmatched: string[] = []
    for (const r of reader.read(html)) {
      const c = byKey.get(key(r.county))
      if (!c) {
        unmatched.push(r.county)
        continue
      }
      if (!fresh.some((s) => s.county_fips === c.fips)) fresh.push({ state, county: c.name, county_fips: c.fips, name: r.name, ...(r.note ? { note: r.note } : {}), source_url: reader.url, retrieved: r.retrieved ?? today })
    }
    if (unmatched.length) console.log(`  ${state}: ${unmatched.length} entries matched no county and were left out: ${unmatched.slice(0, 5).join('; ')}`)
    const { sheriffs, kept } = mergeState(fresh, before)
    if (kept) {
      keepBefore(`read ${fresh.length} counties where the last read had ${before.length}`)
      continue
    }
    if (!sheriffs.length) continue
    out.push(...sheriffs)
    const retrieved = sheriffs.map((s) => s.retrieved).sort().at(-1)!
    states[state] = { title: reader.title, publisher: reader.publisher, url: reader.url, retrieved, count: sheriffs.length }
    console.log(`  ${state}: ${sheriffs.length} of ${byKey.size} counties`)
  }
  if (!out.length) return
  out.sort((a, b) => a.county_fips.localeCompare(b.county_fips))
  const file: SheriffsFile = { built: today, fingerprint: createHash('sha256').update(JSON.stringify(out.map(({ retrieved: _r, ...s }) => s))).digest('hex').slice(0, 16), states, sheriffs: out }
  writeFileSync(OUT, JSON.stringify(file) + '\n')
  console.log(`sheriffs: ${out.length} counties in ${Object.keys(states).length} states → ${OUT}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
