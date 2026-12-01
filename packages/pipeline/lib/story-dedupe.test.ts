import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dedupeStories, type Story } from './story-dedupe.ts'

const s = (title: string, over: Partial<Story> = {}): Story => ({ title, date: '2026-11-19', is_287g: false, is_collab: false, topics: [], ...over })

test('a Google News copy of a direct story is dropped, and its tags are the stronger of the two (#414)', () => {
  const out = dedupeStories([
    s("Tallahassee Commission may strike ICE agreement as AG threatens 'penalties'", { is_287g: true, is_collab: true, topics: ['287g'] }),
    s("Tallahassee Commission may strike ICE agreement as AG threatens 'penalties' - Tallahassee Democrat", { redirect: true, topics: ['local'] }),
  ])
  assert.equal(out.length, 1)
  assert.equal(out[0].redirect, undefined)
  assert.equal(out[0].is_287g, true)
  assert.deepEqual(out[0].topics, ['287g', 'local'])
})

test('a redirect tagged 287(g) lifts the tag onto the direct copy', () => {
  const out = dedupeStories([s('Harris County Sheriff Plans Limited ICE Cooperation - Texas Scorecard', { redirect: true, is_287g: true }), s('Harris County Sheriff Plans Limited ICE Cooperation - Texas Scorecard')])
  assert.deepEqual(out.map((x) => [x.redirect, x.is_287g]), [[undefined, true]])
})

test('two redirects with no direct copy become one; two publishers stay two; one title on two dates stays two', () => {
  assert.equal(dedupeStories([s('Travis County sheriff signs', { redirect: true }), s('Travis County sheriff signs', { redirect: true })]).length, 1)
  assert.equal(dedupeStories([s('Travis County sheriff signs'), s('Travis County sheriff signs'), s('Travis County sheriff signs', { redirect: true })]).length, 2)
  assert.equal(dedupeStories([s('Lo mejor de la noche', { date: '2026-10-27' }), s('Lo mejor de la noche', { date: '2026-10-14' })]).length, 2)
})

test('a story stays in the selection when any copy was in it', () => {
  assert.equal(dedupeStories([s('Doral vuelve a frenar el debate'), s('Doral vuelve a frenar el debate', { redirect: true, extra: true })])[0].extra, undefined)
  assert.equal(dedupeStories([s('Doral vuelve', { extra: true }), s('Doral vuelve', { redirect: true, extra: true })])[0].extra, true)
})
