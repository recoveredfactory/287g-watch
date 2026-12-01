/**
 * /interstates data (#397, #404), rebuilt from the agency files ingest.ts just wrote, so the page and its social
 * card move with ICE's list. Runs after ingest (`pnpm pipeline`) or alone (`pnpm -F pipeline build:interstates`).
 *
 * Input:  data/interstates_geometry.json (geo/interstates_geometry.py), data/interstates_patrols.yaml,
 *         ../web/static/data/dist/{agency_index,terminated_agencies}.json
 * Output: ../web/static/data/dist/interstates.json
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { buildInterstates, type Geometry, type InAgency, type Patrols } from './lib/interstates'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DIST = resolve(__dirname, '../web/static/data/dist')

type Rec = Omit<InAgency, 'officers'> & { lee?: { officer_ct?: number | null } | null }
const read = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T
const active = read<Rec[]>(resolve(DIST, 'agency_index.json'))
const terminated = read<Rec[]>(resolve(DIST, 'terminated_agencies.json'))
const geo = read<Geometry>(resolve(__dirname, 'data/interstates_geometry.json'))
const patrols = parseYaml(readFileSync(resolve(__dirname, 'data/interstates_patrols.yaml'), 'utf8')) as Patrols

// The roster's snapshot date: what the rest of the site calls "as of".
const asOf = active.reduce<string | null>((m, a) => (a.snapshot_date && (!m || a.snapshot_date > m) ? a.snapshot_date : m), null)
if (!asOf) throw new Error('build-interstates: no snapshot_date in agency_index.json')

const agencies: InAgency[] = [...active, ...terminated].map((a) => ({ ...a, officers: a.lee?.officer_ct ?? null }))
const { doc, warnings, notes } = buildInterstates(geo, agencies, patrols, asOf)
writeFileSync(resolve(DIST, 'interstates.json'), JSON.stringify(doc))

const routes = doc.routes as { segs: unknown[] }[]
console.log(
  `\nInterstates: as of ${asOf}, ${(doc.agencies as unknown[]).length} agencies on ${routes.length} routes, ` +
    `${routes.reduce((t, r) => t + r.segs.length, 0)} segments → ${resolve(DIST, 'interstates.json')}`,
)
for (const n of notes) console.log(`  · ${n}`)
for (const w of warnings) console.warn(`  ⚠ ${w}`)
