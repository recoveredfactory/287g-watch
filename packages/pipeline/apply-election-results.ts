// After Election Day: marks the winner and the defeated in data/sheriff_candidates_2026.csv from a
// results file, and points each county's rows at the certified results it was read from.
//
//   pnpm tsx apply-election-results.ts results.csv [--dry-run]
//
// results.csv: fips,name,votes,source_title,source_url,retrieved — one row per candidate, every
// candidate on file for that county, names as the certifying office spells them. A county is
// changed as a whole or not at all: a name that is not on file, a candidate on file that the
// results leave out, a tie, or a malformed row stops the run before anything is written.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { namesMatch, parseCsv } from './lib/elections'

const CANDIDATES_PATH = fileURLToPath(new URL('./data/sheriff_candidates_2026.csv', import.meta.url))
const RESULTS_HEADER = ['fips', 'name', 'votes', 'source_title', 'source_url', 'retrieved']
const CANDIDATES_HEADER = ['fips', 'state', 'county', 'contest_date', 'name', 'party', 'status', 'source_title', 'source_url', 'retrieved', 'signed_moa']

type Result = { fips: string; name: string; votes: number; source_title: string; source_url: string; retrieved: string }

function readResults(path: string): Map<string, Result[]> {
  const [header, ...rows] = parseCsv(readFileSync(path, 'utf8'))
  if (header.join('|') !== RESULTS_HEADER.join('|')) throw new Error(`results: header must be ${RESULTS_HEADER.join(',')}`)
  const byFips = new Map<string, Result[]>()
  rows.forEach((r, i) => {
    const [fips, name, votes, source_title, source_url, retrieved] = r.map((v) => v.trim())
    const label = `results row ${i + 2}`
    if (!/^\d{5}$/.test(fips)) throw new Error(`${label}: fips "${fips}" is not five digits`)
    if (!name) throw new Error(`${label}: no name`)
    if (!/^\d+$/.test(votes)) throw new Error(`${label}: votes "${votes}" is not a whole number`)
    if (!source_title || !source_url) throw new Error(`${label}: no source`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(retrieved)) throw new Error(`${label}: retrieved "${retrieved}" is not a YYYY-MM-DD date`)
    const list = byFips.get(fips) ?? []
    if (list.length && (list[0].source_url !== source_url || list[0].retrieved !== retrieved)) throw new Error(`${label}: ${fips} cites two different results documents`)
    list.push({ fips, name, votes: Number(votes), source_title, source_url, retrieved })
    byFips.set(fips, list)
  })
  return byFips
}

const quote = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

function main() {
  const [path, flag] = process.argv.slice(2)
  if (!path) throw new Error('usage: apply-election-results.ts results.csv [--dry-run]')
  const dryRun = flag === '--dry-run'
  const results = readResults(path)
  const [header, ...rows] = parseCsv(readFileSync(CANDIDATES_PATH, 'utf8'))
  if (header.join('|') !== CANDIDATES_HEADER.join('|')) throw new Error(`candidates: header changed:\n${header.join(' | ')}`)
  const col = Object.fromEntries(CANDIDATES_HEADER.map((h, i) => [h, i])) as Record<(typeof CANDIDATES_HEADER)[number], number>

  let changed = 0
  for (const [fips, county] of results) {
    const mine = rows.filter((r) => r[col.fips] === fips)
    const where = `${fips} (${mine[0]?.[col.county] ?? 'not on file'}, ${mine[0]?.[col.state] ?? ''})`
    if (!mine.length) throw new Error(`results: ${where} has no candidate rows on file; add them first`)
    // Each result names exactly one row on file, and every row on file gets a result.
    const pairs = county.map((res) => {
      const hits = mine.filter((r) => namesMatch(res.name, r[col.name]))
      if (hits.length !== 1) throw new Error(`results: ${where}: "${res.name}" matches ${hits.length} candidates on file (${mine.map((r) => r[col.name]).join('; ')})`)
      return { res, row: hits[0] }
    })
    const left = mine.filter((r) => !pairs.some((p) => p.row === r))
    if (left.length) throw new Error(`results: ${where}: no result for ${left.map((r) => r[col.name]).join('; ')}`)
    if (new Set(pairs.map((p) => p.row)).size !== pairs.length) throw new Error(`results: ${where}: two results name the same candidate`)
    const top = Math.max(...county.map((r) => r.votes))
    if (county.filter((r) => r.votes === top).length !== 1) throw new Error(`results: ${where}: a tie at ${top} votes; settle it by hand`)
    for (const { res, row } of pairs) {
      const status = res.votes === top ? 'winner' : 'defeated'
      console.log(`${dryRun ? 'would set' : 'set'} ${where}: ${row[col.name]} ${row[col.status]} → ${status} (${res.votes.toLocaleString('en-US')} votes)`)
      row[col.status] = status
      row[col.source_title] = res.source_title
      row[col.source_url] = res.source_url
      row[col.retrieved] = res.retrieved
      changed++
    }
  }
  if (dryRun) { console.log(`dry run: ${changed} rows in ${results.size} counties would change`); return }
  writeFileSync(CANDIDATES_PATH, [header, ...rows].map((r) => r.map(quote).join(',')).join('\n') + '\n')
  console.log(`${changed} rows in ${results.size} counties updated; run pnpm pipeline`)
}

main()
