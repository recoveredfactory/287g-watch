// The attribution line is defined once in sources.ts and quoted on the
// methodology page in both languages. This used to be a build-time check in
// build-provenance.ts; a reworded paragraph must not stop the roster refresh,
// so it is a test instead.  Run: pnpm -F pipeline test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SITE_LICENSE, SOURCES } from './sources.ts'

const MESSAGES = resolve(dirname(fileURLToPath(import.meta.url)), '../../web/messages')

test('the attribution line appears in both message files', () => {
  for (const lang of ['en', 'es']) {
    const messages = readFileSync(resolve(MESSAGES, `${lang}.json`), 'utf8')
    assert.ok(messages.includes(SITE_LICENSE.attribution), `messages/${lang}.json no longer carries "${SITE_LICENSE.attribution}"`)
  }
})

test('the CSV credit links to the site', () => {
  assert.equal(SITE_LICENSE.attribution, `${SITE_LICENSE.credit} (${new URL(SITE_LICENSE.attribution_url).host})`)
  assert.ok(SITE_LICENSE.attribution_url.startsWith('https://'))
})

test('every source has a title, publisher, URL and citation template', () => {
  for (const [id, s] of Object.entries(SOURCES)) {
    for (const key of ['title', 'publisher', 'url', 'cite'] as const) assert.ok(s[key], `${id}.${key}`)
    assert.ok(s.url.startsWith('https://'), `${id}.url`)
  }
})
