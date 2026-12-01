#!/usr/bin/env node
// Measures each tool's largest answer against the real data in static/data/dist,
// without Vite or the SDK: the size budget is checked, not designed around.
import { loadRealData, envelopeOf } from './mcp-real-data.mjs'

const { TOOLS } = await import('../src/tools/index.ts')
const data = await loadRealData()
const active = data.active
const biggestAgency = [...active].sort((a, b) => JSON.stringify(b).length - JSON.stringify(a).length)[0].slug
const CASES = {
  search_agencies: [{ status: 'all', limit: 100 }, { q: 'sheriff', limit: 100 }],
  get_agency: [{ slug: biggestAgency }, { slug: 'collier-county-sheriffs-office-fl' }],
  list_roster_changes: [{ since: '2020-01-01', limit: 200 }, { since: '2025-01-01', state: 'TX', limit: 200 }],
  get_state_summary: [{ abbr: 'FL' }, { abbr: 'TX', lang: 'es' }],
  export_dataset: [{}],
  get_entry: [{ id: 'reporting_context' }],
}
for (const tool of TOOLS) {
  for (const args of CASES[tool.name]) {
    const { envelope: env } = await envelopeOf(tool, args, data)
    const chars = JSON.stringify(env).length
    const rows = Array.isArray(env.data) ? env.data.length : Array.isArray(env.data?.changes) ? env.data.changes.length : 1
    console.log(`${tool.name.padEnd(20)} ${JSON.stringify(args).padEnd(44)} ${String(chars).padStart(7)} chars ≈ ${String(Math.round(chars / 4)).padStart(6)} tokens  rows=${rows}  sources=${env.sources.length}${env.next_cursor ? '  +cursor' : ''}`)
  }
}
