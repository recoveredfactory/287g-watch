import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blockedSource } from './news-sources.ts'

test('law firms, aggregators and out-of-area Herald sites are dropped; real outlets with similar names are kept (#415)', () => {
  for (const d of ['vasquezlawnc.com', 'montyramirezlaw.com', 'abogadoquiroga.com', 'quirogalawoffice.com', 'floridaimmigrationlawyers.net', 'jeelani-law.com', 'heflinlawplc.com', 'felipemontoyaattorney.com'])
    assert.equal(blockedSource(`https://${d}/x`, d), 'law firm', d)
  assert.equal(blockedSource('https://khanlist.com/a', 'khanlist.com'), 'aggregator')
  assert.equal(blockedSource('https://cuyahogaherald.com/a', 'cuyahogaherald.com'), 'out-of-area site')
  assert.equal(blockedSource('https://news.google.com/rss/articles/x', 'khanlist.com'), 'aggregator', 'a redirect is judged by its outlet')
  for (const d of ['miamiherald.com', 'elnuevoherald.com', 'herald-zeitung.com', 'law360.com', 'law.com', 'news.bloomberglaw.com', 'prisonlegalnews.org', 'reviewjournal.com', 'univision.com', 'illinoisattorneygeneral.gov'])
    assert.equal(blockedSource(`https://${d}/x`, d), null, d)
  assert.equal(blockedSource('https://news.google.com/rss/articles/x', null), null)
})
