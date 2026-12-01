#!/usr/bin/env tsx
/**
 * Writes static/data/dist/provenance.json: one entry per dataset the site ships,
 * keyed by a stable dataset name, with the file it lives in today, its sha256,
 * size, record count, as-of date, upstream sources and license. The MCP server
 * and the /connect page read this instead of each dataset carrying its own copy
 * of the citation. Clients see the names; the files can move behind them.
 *
 * Run by packages/web/scripts/copy-static-data.mjs after the pipeline, which
 * passes the build commit:  tsx build-provenance.ts --commit=<sha>
 *
 * A required file that is missing fails the build, as it did before this file
 * existed. Nothing else here is fatal: this runs in the web prebuild, so a
 * failure would also stop the nightly roster refresh.
 *
 * Nothing here goes into the three files the CI change gate hashes, so the
 * run date can live in this file without forcing a deploy on every tick.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { SITE_LICENSE, SOURCES, type License, type SourceId } from './lib/sources'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DIST = resolve(__dirname, '../web/static/data/dist')

const commit = process.argv.find((a) => a.startsWith('--commit='))?.slice('--commit='.length) ?? process.env.GITHUB_SHA
if (!commit) throw new Error('provenance: pass --commit=<sha> (copy-static-data.mjs does)')

type RosterMeta = { snapshot: string; snapshot_date: string; url: string; retrieved: string; fbi_lee_years: number[] }
type Json = any

// CC BY 4.0 covers our compilation of each dataset. Every upstream source keeps
// its own terms, listed per source in `sources[].license`.
const COMPILATION: License & { scope: 'compilation' } = { id: SITE_LICENSE.id, name: SITE_LICENSE.name, url: SITE_LICENSE.url, scope: 'compilation' }

type Spec = {
  file: string
  sources: SourceId[]
  license: License & { scope: 'compilation' | 'source' }
  optional?: boolean
  // A lookup table with no date of its own (as_of is null, without a warning).
  undated?: boolean
  records: (json: Json, text: string) => number
}

const csvRows = (_: Json, text: string) => text.split('\n').filter(Boolean).length - 1
const rosterSources: SourceId[] = ['ice_roster', 'moa_pdfs', 'fbi_lee', 'census_gazetteer']

// Stable names. Tools, docs and clients refer to these; `file` is where the
// bytes are today and may change without notice.
export const DATASETS = {
  roster: { file: 'agency_index.json', sources: [...rosterSources, 'agreements_csv'], license: COMPILATION, records: (j) => j.length },
  terminated: { file: 'terminated_agencies.json', sources: rosterSources, license: COMPILATION, records: (j) => j.length },
  pending: { file: 'pending_agencies.json', sources: ['ice_roster'], license: COMPILATION, records: (j) => j.length },
  state_meta: { file: 'state_meta.json', sources: ['ice_roster', 'fbi_lee'], license: COMPILATION, records: (j) => j.length },
  agencies_csv: { file: 'downloads/287g-agencies-latest.csv', sources: rosterSources, license: COMPILATION, records: csvRows },
  data_dictionary: { file: 'downloads/287g-agencies-data-dictionary.csv', sources: [], license: COMPILATION, records: csvRows },
  county_votes_2024: { file: 'county_votes_2024.json', sources: ['mit_election_lab'], license: { ...SOURCES.mit_election_lab.license!, scope: 'source' }, records: (j) => Object.keys(j.counties).length },
  elections_2026: { file: 'sheriff_elections_2026.json', sources: ['elections_bolts', 'elections_candidates'], license: COMPILATION, records: (j) => Object.keys(j.counties).length },
  muckrock: { file: 'muckrock_requests.json', sources: ['muckrock'], license: COMPILATION, records: (j) => j.requests.length },
  legislation: { file: 'legislation_stance.json', sources: [], license: COMPILATION, records: (j) => Object.keys(j).length },
  news: { file: 'news/index.json', sources: ['news_briefs'], license: COMPILATION, optional: true, records: (j) => j.states.length },
  // Each state's pool of press articles, pulled from the corpus on every refresh (build-news-pools.ts).
  news_pool: { file: 'news_pool/index.json', sources: ['news_pool'], license: COMPILATION, optional: true, records: (j) => j.states.length },
  // Current sheriffs by county from state sheriffs' associations, Missouri's and Mississippi's from the state (build-current-sheriffs.ts, #446).
  current_sheriffs: { file: 'current_sheriffs.json', sources: ['sheriff_associations', 'county_associations', 'mo_law_enforcement_agencies', 'ms_county_directory'], license: COMPILATION, optional: true, records: (j) => j.sheriffs.length },
  // State counts from the Deportation Data Project (#281). Optional: the files are built in CI and carried forward from the live site.
  detainers: { file: 'detainer_stats.json', sources: ['ddp'], license: COMPILATION, optional: true, records: (j) => j.counted },
  arrests: { file: 'arrest_stats.json', sources: ['ddp'], license: COMPILATION, optional: true, records: (j) => j.counted },
  // The text of each agreement PDF, one file per agreement beside this manifest (build-moa-text.ts).
  agreement_text: { file: 'moa_text/index.json', sources: ['moa_pdfs'], license: { ...SOURCES.moa_pdfs.license!, scope: 'source' }, optional: true, records: (j) => j.agreements },
  // ICE's list joined to the interstates (#404), rebuilt on every site build; the MCP serves it (#435).
  interstates: { file: 'interstates.json', sources: ['ice_roster', 'census_roads', 'census_gazetteer'], license: COMPILATION, records: (j) => j.routes.length },
  // ZIP code areas to counties and cities, for search by ZIP (#438). A lookup table, dated by its Census vintage only.
  zip_lookup: { file: 'zip_lookup.json', sources: ['census_zcta'], license: COMPILATION, undated: true, records: (j) => Object.keys(j.zips).length },
  moa_documents: { file: 'moa_documents.json', sources: ['moa_pdfs'], license: COMPILATION, undated: true, records: (j) => Object.keys(j).length },
} satisfies Record<string, Spec>

export type DatasetName = keyof typeof DATASETS

function readJson(file: string): Json {
  return JSON.parse(readFileSync(resolve(DIST, file), 'utf8'))
}

// The date a dataset speaks for: the ICE roster snapshot for roster-derived
// files, the upstream publication for third-party files, the last build for
// the briefs. One rule per dataset. A dataset whose date cannot be read gets
// null and a warning, never today's date and never a failed deploy.
function asOf(name: DatasetName, json: Json, roster: RosterMeta): string | null {
  switch (name) {
    case 'roster':
    case 'terminated':
    case 'pending':
    case 'state_meta':
    case 'agencies_csv':
    case 'data_dictionary':
      return roster.snapshot_date
    case 'county_votes_2024':
      return String(json.source.version).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')
    case 'elections_2026':
      return newest(Object.values(json.counties as Record<string, { candidates?: { source?: { retrieved?: string } } }>).map((c) => c.candidates?.source?.retrieved))
    case 'muckrock':
      return json.snapshot_date ?? null
    case 'legislation': {
      const doc = parseYaml(readFileSync(resolve(__dirname, 'data/legislation_stance.yaml'), 'utf8')) as { states: Record<string, { verified_date?: string }> }
      return newest(Object.values(doc.states).map((s) => s?.verified_date))
    }
    case 'news':
      return newest((json.states as { built_at?: string }[]).map((s) => s.built_at))?.slice(0, 10) ?? null
    case 'detainers':
    case 'arrests':
      return json.last_date ?? null
    case 'agreement_text':
      return json.as_of ?? null
    case 'current_sheriffs':
      return json.built ?? null
    case 'news_pool':
      return json.gathered ?? null
    case 'interstates':
      return json.as_of ?? null
    case 'moa_documents':
      return null
  }
}

function newest(dates: (string | undefined)[]): string | null {
  const known = dates.filter((d): d is string => typeof d === 'string' && d.length > 0).sort()
  return known.length ? known[known.length - 1] : null
}

const roster = readJson('roster_meta.json') as RosterMeta
if (!roster.snapshot || !roster.snapshot_date) throw new Error('provenance: roster_meta.json is missing the snapshot')

const datasets: Record<string, unknown> = {}
for (const [name, spec] of Object.entries(DATASETS) as [DatasetName, Spec][]) {
  const path = resolve(DIST, spec.file)
  if (!existsSync(path)) {
    if (spec.optional) {
      console.log(`provenance: ${name} (${spec.file}) absent (optional)`)
      continue
    }
    throw new Error(`provenance: ${spec.file} was not produced by the pipeline`)
  }
  const buf = readFileSync(path)
  const text = buf.toString('utf8')
  const json = spec.file.endsWith('.json') ? JSON.parse(text) : null
  const as_of = asOf(name, json, roster)
  if (!as_of && !spec.undated) console.warn(`provenance: WARNING ${name} (${spec.file}) has no as-of date; writing null`)
  datasets[name] = {
    file: spec.file,
    sha256: createHash('sha256').update(buf).digest('hex'),
    bytes: buf.length,
    records: spec.records(json, text),
    as_of,
    sources: spec.sources.map((id) => ({ id, ...SOURCES[id] })),
    license: spec.license,
  }
}

const out = {
  built: new Date().toISOString(),
  commit,
  site: {
    ...SITE_LICENSE,
    license_note: `${SITE_LICENSE.short} covers 287(g) Watch's compilation of each dataset. Each upstream source keeps its own terms; see sources[].license on the dataset.`,
  },
  roster: { snapshot: roster.snapshot, snapshot_date: roster.snapshot_date, url: roster.url, retrieved: roster.retrieved },
  datasets,
}
writeFileSync(resolve(DIST, 'provenance.json'), JSON.stringify(out, null, 2) + '\n')
console.log(`provenance: ${Object.keys(datasets).length} datasets, roster ${roster.snapshot_date}, commit ${commit.slice(0, 8)}`)
