#!/usr/bin/env tsx
/**
 * Pulls each state's pool of press articles from the news corpus and publishes
 * it: static/data/dist/news_pool/<ABBR>.json and news_pool/index.json.
 *
 * The pool is what the state briefs are written from. Its subject is local and
 * state police working with ICE and DHS and the fights over it (#405): 287(g)
 * agreements, laws and ballot measures that bar or compel cooperation,
 * lawsuits, sheriffs and officials in conflict. Those articles are the core
 * (is_collab); wider enforcement and detention news in the state fills what
 * is left. Screened for relevance, in English and Spanish. It comes from the PromptQL program `news_state_pool`, which runs
 * the briefs' own selection (window, filters, language caps) as plain SQL with
 * no model call, so this is cheap enough to run on every refresh. The briefs
 * (build-news-summaries.ts) are prose and are rebuilt far less often; the MCP
 * server's list_news reads these pools so the coverage it returns is current
 * even where the prose is old.
 *
 * A state the program could not pull keeps its previous file. A run that fails
 * outright changes nothing and exits 0: news must never block a data refresh.
 *
 * Env: PQL_NEWS_URL, PQL_NEWS_TOKEN: the brief program's. The site's token is
 *      scoped to that one program, so the pool is a second entrypoint on it
 *      (pool.run.json) and not a call to `news_state_pool`, which runs the same
 *      code. PQL_POOL_URL, if set, calls a standalone pool program instead.
 * Run: pnpm -F pipeline build:news-pools            # every state
 *      pnpm -F pipeline build:news-pools PA VT      # just these
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { STATE_NAMES } from './states.js'
import { SITE_LICENSE } from './lib/sources'
import { keepHistory } from './lib/pool-history'
import { blockedSource } from './lib/news-sources'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '../..')
const OUT_DIR = resolve(__dirname, '../web/static/data/dist/news_pool')
const PROGRAM = 'news_bilingual_brief (pool.run.json)'
const TIMEOUT_MS = Number(process.env.POOL_TIMEOUT_MS) || 300_000
const CHUNK = Number(process.env.POOL_CHUNK) || 18

function env(key: string): string | undefined {
  if (process.env[key]) return process.env[key]
  const envPath = resolve(REPO_ROOT, '.env')
  if (!existsSync(envPath)) return undefined
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m && m[1] === key) return m[2].replace(/^["']|["']$/g, '')
  }
  return undefined
}

type Row = Record<string, unknown>
type Artifact = { name: string; data: unknown }
type ProgramResult = { artifacts?: Artifact[]; status?: string; error?: unknown; logs?: string }

// redirect: the corpus holds no direct publisher link for the article, only a Google News one.
// extra: about collaboration and in the window, but outside the capped selection the briefs are written from.
// archived: no longer in the program's window; kept from an earlier pull so coverage does not age out (#429).
// is_collab: about local or state police working with ICE or DHS, or a fight over it. Every is_287g article is one.
export type PoolArticle = { title: string; url: string; redirect?: true; extra?: true; archived?: true; publication: string | null; date: string | null; fetched: string | null; lang: string; is_287g: boolean; is_collab: boolean; topics: string[] }
export type PoolFile = {
  abbr: string
  state: string
  // The day the pool was pulled from the corpus.
  gathered: string
  window: { start: string | null; end: string | null; mode: string | null; expanded: boolean }
  // matching: every article in the window that passes the filters. selection: the capped, deduplicated list the
  // briefs are written from. pool: everything below, the selection plus the other collaboration articles in the window.
  // matching_collab is absent when the program that built the pool predates #405.
  counts: { matching: number; matching_287g: number; matching_collab?: number; selection: number; pool: number; archived?: number; pool_287g: number; pool_collab: number; en: number; es: number; other: number }
  newest: string | null
  fingerprint: string
  license: typeof LICENSE
  articles: PoolArticle[]
}

const LICENSE = { note: `The list is compiled by ${SITE_LICENSE.credit} (${SITE_LICENSE.short}); each article belongs to its publisher.`, id: SITE_LICENSE.id, url: SITE_LICENSE.url }

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v) || 0)
const truthy = (v: unknown): boolean => v === true || v === 'true' || v === 1 || v === 'yes'
const day = (v: unknown): string | null => str(v)?.slice(0, 10) ?? null
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : (str(v) ?? '').split(',')).map((s) => s.trim()).filter(Boolean)

// One state's file from the program's two tables. Newest first; an article with no publication date sorts last.
// previous: the state's last published pool, whose articles stay after they leave the window (#429).
export function buildPool(abbr: string, meta: Row, rows: Row[], gathered: string, previous?: PoolFile | null): PoolFile {
  const fresh: PoolArticle[] = rows
    .flatMap((r) => {
      const title = str(r.title)
      const direct = str(r.url)
      const url = direct ?? str(r.stored_url)
      if (!title || !url || blockedSource(url, str(r.publication))) return []
      const lang = str(r.language)
      const extra = r.in_pool === false || r.in_pool === 'false'
      const topics = list(r.topics)
      const is_287g = truthy(r.is_287g)
      // A program from before #405 sends no is_collab; the topics say the same thing.
      const is_collab = r.is_collab === undefined || r.is_collab === null ? is_287g || topics.includes('ice-local-collaboration') : truthy(r.is_collab)
      return [{ title, url, ...(direct ? {} : { redirect: true as const }), ...(extra ? { extra: true as const } : {}), publication: str(r.publication), date: day(r.published_at), fetched: day(r.fetched_at), lang: lang === 'en' || lang === 'es' ? lang : 'other', is_287g, is_collab, topics }]
    })
  // A source blocked since an article was kept is dropped from the kept ones too (#415).
  const articles = keepHistory(fresh, previous?.articles.filter((a) => !blockedSource(a.url, a.publication)))
  const count = (l: string) => articles.filter((a) => a.lang === l).length
  return {
    abbr,
    state: STATE_NAMES[abbr] ?? str(meta.state_full) ?? abbr,
    gathered,
    window: { start: day(meta.window_start), end: day(meta.window_end), mode: str(meta.window_mode), expanded: truthy(meta.thin_expanded) },
    counts: { matching: num(meta.n_matching), matching_287g: num(meta.n_287g), ...(meta.n_collab === undefined || meta.n_collab === null ? {} : { matching_collab: num(meta.n_collab) }), selection: articles.filter((a) => !a.extra && !a.archived).length, pool: articles.length, archived: articles.filter((a) => a.archived).length, pool_287g: articles.filter((a) => a.is_287g).length, pool_collab: articles.filter((a) => a.is_collab).length, en: count('en'), es: count('es'), other: count('other') },
    newest: articles.find((a) => a.date)?.date ?? null,
    fingerprint: str(meta.fingerprint) ?? '',
    license: LICENSE,
    articles,
  }
}

async function runProgram(url: string, token: string, entrypoint: string, states: string): Promise<ProgramResult> {
  const boundary = '----287gPoolBoundaryQm3Tz8Wn'
  const part = (name: string, value: string) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\nContent-Type: application/json\r\n\r\n${value}\r\n`
  const body =
    part('manifest', JSON.stringify({ inputs: [{ name: 'trigger', title: 'trigger', artifact_type: 'table' }], entrypoint })) +
    part('trigger', JSON.stringify([{ states }])) +
    `--${boundary}--\r\n`
  const res = await fetch(url, { method: 'POST', headers: { Authorization: `pat ${token}`, 'Content-Type': `multipart/form-data; boundary=${boundary}` }, body, signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 300)}`)
  return (await res.json()) as ProgramResult
}

async function main() {
  const token = env('PQL_NEWS_TOKEN')
  const standalone = env('PQL_POOL_URL')
  const url = standalone ?? env('PQL_NEWS_URL')
  if (!token || !url) {
    console.warn('news-pools: PQL_NEWS_URL / PQL_NEWS_TOKEN not set; pools left as they are')
    return
  }
  const asked = process.argv.slice(2).filter((a) => /^[A-Za-z]{2}$/.test(a)).map((a) => a.toUpperCase())
  // The program has 300 seconds per call and all states take most of that, so they go in three
  // calls. A call that fails leaves its states on their previous pool and the others still land.
  const all = asked.length ? asked : Object.keys(STATE_NAMES).sort()
  const chunks: string[][] = []
  for (let i = 0; i < all.length; i += CHUNK) chunks.push(all.slice(i, i + CHUNK))
  const metas: Row[] = []
  const articleRows: Row[] = []
  for (const chunk of chunks) {
    const label = `${chunk[0]}–${chunk[chunk.length - 1]}`
    let result: ProgramResult
    try {
      result = await runProgram(url, token, standalone ? 'default.run.json' : 'pool.run.json', chunk.join(','))
    } catch (e) {
      console.warn(`::warning title=News pools not refreshed (${label})::${PROGRAM} could not be called (${e instanceof Error ? e.message : e}); those states keep their previous pool`)
      continue
    }
    const table = (name: string): Row[] => {
      const data = result.artifacts?.find((a) => a.name === name)?.data
      return Array.isArray(data) ? (data as Row[]) : []
    }
    if (result.status !== 'completed' || !table('pool_meta').length) {
      // The program's own log is the only place the real exception appears; keep its tail.
      console.warn(`::warning title=News pools not refreshed (${label})::${PROGRAM} returned status=${result.status} error=${JSON.stringify(result.error)}; those states keep their previous pool`)
      if (result.logs) console.warn(result.logs.slice(-3000))
      continue
    }
    metas.push(...table('pool_meta'))
    articleRows.push(...table('pool_articles'))
  }
  if (!metas.length) return
  const byState = new Map<string, Row[]>()
  for (const r of articleRows) {
    const abbr = String(r.state ?? '').toUpperCase()
    byState.set(abbr, [...(byState.get(abbr) ?? []), r])
  }
  mkdirSync(OUT_DIR, { recursive: true })
  const gathered = new Date().toISOString().slice(0, 10)
  const failed: string[] = []
  let written = 0
  for (const meta of metas) {
    const abbr = String(meta.state ?? '').toUpperCase()
    if (!STATE_NAMES[abbr]) continue
    if (str(meta.error)) {
      failed.push(`${abbr}: ${str(meta.error)}`)
      continue
    }
    // The refresh job carries every live pool down before this runs; a local run reads the last one written.
    const path = resolve(OUT_DIR, `${abbr}.json`)
    const previous = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as PoolFile) : null
    writeFileSync(path, JSON.stringify(buildPool(abbr, meta, byState.get(abbr) ?? [], gathered, previous)) + '\n')
    written++
  }
  // The index lists every pool on disk, fresh or carried, so the site and the MCP see one manifest.
  const states = Object.keys(STATE_NAMES)
    .sort()
    .flatMap((abbr) => {
      const path = resolve(OUT_DIR, `${abbr}.json`)
      if (!existsSync(path)) return []
      const p = JSON.parse(readFileSync(path, 'utf8')) as PoolFile
      return [{ abbr, gathered: p.gathered, articles: p.counts.pool, spanish: p.counts.es, newest: p.newest, fingerprint: p.fingerprint }]
    })
  writeFileSync(resolve(OUT_DIR, 'index.json'), JSON.stringify({ gathered: states.map((s) => s.gathered).sort().at(-1) ?? null, states }, null, 2) + '\n')
  console.log(`news-pools: ${written} states pulled on ${gathered}, ${states.length} pools published → ${OUT_DIR}`)
  if (failed.length) console.warn(`::warning title=News pools: ${failed.length} states kept their previous pool::${failed.join('; ').slice(0, 800)}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
