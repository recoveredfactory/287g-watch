#!/usr/bin/env node
/**
 * Stage tracked data files into static/data/dist before `vite build`.
 *
 * Why this exists: packages/web/static/data is gitignored, so the only files
 * SvelteKit sees at build time are whatever the pipeline just generated. Data
 * the pipeline *can't* regenerate in CI has to be copied in from a tracked path
 * or it silently drops out of the build.
 *
 * That drop is not a graceful degradation. A file missing from static/ is
 * missing from `manifest.assets`, so a server `load` that fetches it takes
 * SvelteKit's non-asset path and recurses back into the app instead of reading
 * a file — which returns a 200 whose body is already consumed, and `.json()`
 * throws "Body is unusable". That was the intermittent 500 on every agency page
 * (#267). Keep this list in sync with any tracked-but-not-generated data file.
 *
 * legislation_stance.json is the generated flavor of the same problem: its
 * source YAML is tracked but nothing else in CI builds the JSON, so it is built
 * here and the build fails if it doesn't appear.
 */
import { copyFileSync, mkdirSync, existsSync, writeFileSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DIST = resolve(__dirname, '../static/data/dist')

const FILES = [
  ['../../pipeline/data/muckrock_snapshot.json', 'muckrock_requests.json'],
  ['../../pipeline/data/detainer_stats.json', 'detainer_stats.json'],
  ['../../pipeline/data/arrest_stats.json', 'arrest_stats.json'],
  // The MOA directory → document map; the MCP server fetches it instead of bundling it.
  ['../../shared/src/data/moa-documents.json', 'moa_documents.json'],
  // ZIP code areas to counties and cities (#438); fetched by the MCP server, too big to bundle.
  ['../../shared/src/data/zip-lookup.json', 'zip_lookup.json'],
]

// Flipping SHOW_SUCCESS_STORIES on without a file to serve would hit the same
// missing-asset failure as #267, so the flag makes the file mandatory.
if (/SHOW_SUCCESS_STORIES\s*=\s*true/.test(readFileSync(resolve(__dirname, '../src/lib/features.ts'), 'utf8'))) {
  FILES.push(['../../pipeline/data/success_stories.json', 'success_stories.json'])
}

mkdirSync(DIST, { recursive: true })
for (const [from, to] of FILES) {
  const src = resolve(__dirname, from)
  if (!existsSync(src)) {
    console.error(`copy-static-data: missing tracked source ${src}`)
    process.exit(1)
  }
  copyFileSync(src, resolve(DIST, to))
  console.log(`copy-static-data: ${to}`)
}

execFileSync('pnpm', ['-F', 'pipeline', 'build:legislation'], { stdio: 'inherit' })
if (!existsSync(resolve(DIST, 'legislation_stance.json'))) {
  console.error('copy-static-data: legislation_stance.json was not produced')
  process.exit(1)
}
console.log('copy-static-data: legislation_stance.json')

// Agreement text for the MCP server: published only when the pipeline's text
// cache is on this machine (CI restores it with the MOA extracts). A build
// without it ships no moa_text/ and provenance.json leaves the dataset out.
if (existsSync(resolve(__dirname, '../../pipeline/data/moa_text')) && existsSync(resolve(__dirname, '../../pipeline/data/moa_agreements.json'))) {
  execFileSync('pnpm', ['-F', 'pipeline', 'build:moa-text'], { stdio: 'inherit' })
} else {
  console.log('copy-static-data: no agreement text cache; moa_text/ not published')
}

// /interstates is ICE's list joined to the interstate geometry (#404). Built here, from the agency files this build
// ships, so the page, its copy and its social card can never lag the rest of the site.
execFileSync('pnpm', ['-F', 'pipeline', 'build:interstates'], { stdio: 'inherit' })
if (!existsSync(resolve(DIST, 'interstates.json'))) {
  console.error('copy-static-data: interstates.json was not produced')
  process.exit(1)
}
console.log('copy-static-data: interstates.json')

// Stamp the commit this bundle was built from, so the CI change gate can tell a
// code change from a data change. Without it the gate only hashes the data
// files, and a code-only fix — like the one that made this script necessary —
// hashes identical to what's live and never deploys.
//
// Deliberately NOT part of the gate's data-hash loop: it moves on every commit,
// so hashing it there would deploy on every tick.
const commit =
  process.env.GITHUB_SHA ??
  (() => {
    try {
      return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    } catch {
      return 'unknown'
    }
  })()

writeFileSync(resolve(DIST, 'build_meta.json'), JSON.stringify({ commit }, null, 2) + '\n')
console.log(`copy-static-data: build_meta.json (commit=${commit.slice(0, 8)})`)

// provenance.json: sha256, record count, as-of date, sources and license per
// dataset. Its allowlist is also the "did the pipeline produce everything"
// check, so a missing download CSV or elections file fails here.
execFileSync('pnpm', ['-F', 'pipeline', 'build:provenance', `--commit=${commit}`], { stdio: 'inherit' })
if (!existsSync(resolve(DIST, 'provenance.json'))) {
  console.error('copy-static-data: provenance.json was not produced')
  process.exit(1)
}
