// Checks that every document the elections layer cites still answers, so a county that moves a
// PDF is noticed before a reader follows the link.
//
//   pnpm tsx check-election-sources.ts
//
// Exits 1 on a missing or broken document. A site that turns away scripted requests (403, 429)
// is listed as blocked, not broken, since the document is usually still there in a browser.
import { fileURLToPath } from 'node:url'
import { citedUrls, readArchive } from './archive-election-sources'

const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36 287g-watch link check'
const BLOCKED = new Set([401, 403, 429])

async function probe(url: string): Promise<number | string> {
  try {
    const res = await fetch(url, { method: 'GET', redirect: 'follow', headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(45_000) })
    // Read nothing beyond the headers; a body of hundreds of pages is beside the point.
    await res.body?.cancel()
    return res.status
  } catch (e) {
    return (e as Error).name === 'TimeoutError' ? 'timeout' : (e as Error).message
  }
}

async function main() {
  const urls = citedUrls()
  const archive = readArchive()
  const broken: string[] = []
  const blocked: string[] = []
  const unarchived = urls.filter((u) => !archive.has(u))
  for (const url of urls) {
    const status = await probe(url)
    const ok = typeof status === 'number' && status >= 200 && status < 300
    if (ok) continue
    if (typeof status === 'number' && BLOCKED.has(status)) blocked.push(`${status} ${url}`)
    else broken.push(`${status} ${url}`)
  }
  console.log(`${urls.length} cited documents: ${urls.length - broken.length - blocked.length} answered, ${blocked.length} blocked, ${broken.length} broken, ${unarchived.length} without an archived copy`)
  for (const b of blocked) console.log(`  blocked ${b}`)
  for (const b of broken) console.log(`  BROKEN  ${b}${archive.has(b.split(' ')[1]) ? ` (archived: ${archive.get(b.split(' ')[1])!.archived_url})` : ''}`)
  for (const u of unarchived) console.log(`  not archived ${u}`)
  if (broken.length) process.exit(1)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(e); process.exit(1) })
}
