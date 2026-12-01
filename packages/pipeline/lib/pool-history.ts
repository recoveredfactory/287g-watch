import { dedupeStories, type Story } from './story-dedupe.ts'

// A pool is pulled from a 90-day window, so without this an article ages out
// on its own (#429). The last pool's articles are kept, marked archived; where
// an article is in both, this pull's copy wins, as the more up to date.
export function keepHistory<T extends Story & { url: string }>(fresh: T[], previous: T[] = []): T[] {
  const pulled = new Set(fresh.map((a) => a.url))
  const carried = previous.filter((a) => !pulled.has(a.url)).map((a) => ({ ...a, archived: true as const }))
  return dedupeStories([...fresh, ...carried]).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.url.localeCompare(b.url))
}
