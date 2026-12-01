// McpData built through the real loader, with a fetch that reads the web
// package's static/data/dist from disk, so the tools can be run from a plain
// Node script with no server and no network.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const DIST = resolve(here, '../../web/static/data/dist')
export const CTX = { origin: 'https://287g.recoveredfactory.net', dataOrigin: 'https://287g.recoveredfactory.net' }

// Answers the loader's GETs from disk; 404 for a file the pipeline didn't write.
export function fileFetch(url) {
  const file = new URL(url).pathname.replace(/^\/data\/dist\//, '')
  const path = resolve(DIST, file)
  if (!existsSync(path)) return Promise.resolve(new Response('not found', { status: 404 }))
  return Promise.resolve(new Response(readFileSync(path), { status: 200 }))
}

export async function loadRealData() {
  const { createDataSource } = await import('../src/loader.ts')
  return createDataSource({ dataOrigin: CTX.origin, fetch: fileFetch }).load()
}

export async function envelopeOf(tool, args, data) {
  const { finishEnvelope } = await import('../src/server.ts')
  const r = await tool.run(args, data, CTX)
  return { envelope: finishEnvelope(tool.name, args, r, data, CTX), links: r.links ?? [] }
}
