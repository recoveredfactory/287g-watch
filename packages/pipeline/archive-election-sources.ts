// Saves every document the elections layer cites to the Wayback Machine and records the archived
// copy in data/election_source_archive.csv, so a citation outlives the county website it points at.
//
//   pnpm tsx archive-election-sources.ts
//
// Idempotent: URLs already in the file are skipped, a snapshot taken since the cutoff is reused,
// and only the rest are saved, one every few seconds, since archive.org rate-limits anonymous saves.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { parseCsv } from './lib/elections'

const CANDIDATES_PATH = fileURLToPath(new URL('./data/sheriff_candidates_2026.csv', import.meta.url))
const SHERIFFS_PATH = fileURLToPath(new URL('./data/sheriff_elections_2026.yaml', import.meta.url))
export const ARCHIVE_PATH = fileURLToPath(new URL('./data/election_source_archive.csv', import.meta.url))
const ARCHIVE_HEADER = ['url', 'archived_url', 'archived_at']
// A snapshot older than this predates the 2026 documents and is not a copy of what we read.
const CUTOFF = '20260901'
const PAUSE_MS = 6000
const USER_AGENT = '287g-watch elections source archiver (https://github.com/recoveredfactory/287g-watch)'

type Entry = { url: string; archived_url: string; archived_at: string }

export function citedUrls(): string[] {
  const [header, ...rows] = parseCsv(readFileSync(CANDIDATES_PATH, 'utf8'))
  const col = header.indexOf('source_url')
  if (col < 0) throw new Error('archive: sheriff_candidates_2026.csv has no source_url column')
  const urls = new Set(rows.map((r) => r[col].trim()))
  const doc = parseYaml(readFileSync(SHERIFFS_PATH, 'utf8')) as { source: { url: string }; states: Record<string, { source?: { url: string }; voter_info?: { url: string } }> }
  urls.add(doc.source.url)
  for (const rule of Object.values(doc.states)) {
    if (rule.source?.url) urls.add(rule.source.url)
    if (rule.voter_info?.url) urls.add(rule.voter_info.url)
  }
  return [...urls].filter(Boolean).sort()
}

export function readArchive(): Map<string, Entry> {
  if (!existsSync(ARCHIVE_PATH)) return new Map()
  const [header, ...rows] = parseCsv(readFileSync(ARCHIVE_PATH, 'utf8'))
  if (header.join('|') !== ARCHIVE_HEADER.join('|')) throw new Error(`archive: header changed:\n${header.join(' | ')}`)
  return new Map(rows.map((r) => [r[0], { url: r[0], archived_url: r[1], archived_at: r[2] }]))
}

function writeArchive(entries: Map<string, Entry>): void {
  const quote = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  const lines = [...entries.values()].sort((a, b) => a.url.localeCompare(b.url)).map((e) => [e.url, e.archived_url, e.archived_at].map(quote).join(','))
  writeFileSync(ARCHIVE_PATH, [ARCHIVE_HEADER.join(','), ...lines].join('\n') + '\n')
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// archive.org drops connections under load; a dropped connection is retried, a refusal is not.
async function fetchRetrying(url: string, init: RequestInit, attempt = 1): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(120_000) })
  } catch (e) {
    if (attempt >= 4) throw e
    await sleep(15_000 * attempt)
    return fetchRetrying(url, init, attempt + 1)
  }
}

// A snapshot archive.org already holds, if it is recent enough to be the document we read.
async function existingSnapshot(url: string): Promise<Entry | null> {
  const res = await fetchRetrying(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`, { headers: { 'user-agent': USER_AGENT } })
  if (!res.ok) throw new Error(`archive: availability check failed for ${url}: ${res.status}`)
  const body = (await res.json()) as { archived_snapshots?: { closest?: { url: string; timestamp: string; status: string } } }
  const snap = body.archived_snapshots?.closest
  if (!snap || snap.status !== '200' || snap.timestamp < CUTOFF) return null
  return { url, archived_url: snap.url.replace(/^http:/, 'https:'), archived_at: snap.timestamp }
}

// Save Page Now answers with a redirect to the new snapshot; 429 means slow down.
async function save(url: string, attempt = 1): Promise<Entry> {
  const res = await fetchRetrying(`https://web.archive.org/save/${url}`, { redirect: 'manual', headers: { 'user-agent': USER_AGENT } })
  if (res.status === 429 || res.status >= 500) {
    if (attempt >= 4) throw new Error(`archive: gave up saving ${url} after ${attempt} tries (${res.status})`)
    await sleep(60_000 * attempt)
    return save(url, attempt + 1)
  }
  const location = res.headers.get('location') ?? res.headers.get('content-location')
  const m = location && /\/web\/(\d{14})\//.exec(location)
  if (!location || !m) throw new Error(`archive: no snapshot location for ${url} (${res.status})`)
  return { url, archived_url: location.startsWith('http') ? location : `https://web.archive.org${location}`, archived_at: m[1] }
}

async function main() {
  const entries = readArchive()
  const todo = citedUrls().filter((u) => !entries.has(u))
  console.log(`${entries.size} archived, ${todo.length} to do`)
  // One document archive.org will not take (a site that refuses its crawler) should not stop the rest.
  const failed: string[] = []
  for (const url of todo) {
    try {
      const found = await existingSnapshot(url)
      const entry = found ?? (await save(url))
      entries.set(url, entry)
      writeArchive(entries)
      console.log(`  ${found ? 'had' : 'saved'} ${entry.archived_at} ${url}`)
      if (!found) await sleep(PAUSE_MS)
    } catch (e) {
      failed.push(url)
      console.warn(`  FAILED ${url}: ${(e as Error).message}`)
    }
  }
  console.log(`done: ${entries.size} archived copies in ${ARCHIVE_PATH}; ${failed.length} failed`)
  if (failed.length) process.exit(1)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(e); process.exit(1) })
}
