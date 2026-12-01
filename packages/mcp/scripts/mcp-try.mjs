#!/usr/bin/env node
// Prints one tool's answer on the real data, for reading it the way a client would.
//   node scripts/mcp-try.mjs                              lists the tools and their arguments
//   node scripts/mcp-try.mjs get_agency '{"slug":"collier-county-sheriffs-office-fl"}'
//   node scripts/mcp-try.mjs search_agencies '{"state":"FL","q":"sheriff"}' --compact
import { loadRealData, envelopeOf } from './mcp-real-data.mjs'

const { TOOLS } = await import('../src/tools/index.ts')
const { ToolError } = await import('../src/envelope.ts')
const [name, rawArgs, ...flags] = process.argv.slice(2)

if (!name) {
  for (const t of TOOLS) {
    console.log(`\n${t.name}  (${t.title})\n  ${t.description}`)
    for (const [k, v] of Object.entries(t.inputSchema.properties ?? {})) {
      const req = t.inputSchema.required?.includes(k) ? ' (required)' : ''
      console.log(`  - ${k}${req}: ${v.description ?? ''}${v.enum ? ` [${v.enum.join(' | ')}]` : ''}`)
    }
  }
  process.exit(0)
}

const tool = TOOLS.find((t) => t.name === name)
if (!tool) {
  console.error(`no tool named ${name}; one of ${TOOLS.map((t) => t.name).join(', ')}`)
  process.exit(1)
}
const args = rawArgs ? JSON.parse(rawArgs) : {}
const data = await loadRealData()
try {
  const { envelope, links } = await envelopeOf(tool, args, data)
  const text = JSON.stringify(envelope, null, flags.includes('--compact') ? 0 : 2)
  console.log(text)
  for (const l of links) console.log(`\nresource_link  ${l.uri}\n  ${l.name}${l.description ? `\n  ${l.description}` : ''}`)
  console.error(`\n${text.length} chars ≈ ${Math.round(text.length / 4)} tokens`)
} catch (e) {
  if (e instanceof ToolError) {
    console.log(`isError: ${e.message}`)
  } else throw e
}
