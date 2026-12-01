import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keepHistory } from './pool-history.ts'

const a = (title: string, url: string, date: string, over: Record<string, unknown> = {}) => ({ title, url, date, is_287g: false, is_collab: true, topics: [] as string[], ...over })

test('articles that leave the window stay, marked archived; this pull wins where an article is in both (#429)', () => {
  const first = [a('Doral council to vote on ending agreement', 'https://a.example/doral', '2026-07-01', { is_287g: true }), a('Old county story', 'https://a.example/old', '2026-07-02')]
  const second = keepHistory([a('Doral council postpones vote', 'https://a.example/doral-2', '2026-11-19', { is_287g: true }), a('Old county story, updated headline', 'https://a.example/old', '2026-07-02', { is_287g: true })], first)
  assert.deepEqual(second.map((x) => [x.url, x.archived]), [
    ['https://a.example/doral-2', undefined],
    ['https://a.example/old', undefined],
    ['https://a.example/doral', true],
  ])
  const updated = second.find((x) => x.url === 'https://a.example/old')!
  assert.equal(updated.title, 'Old county story, updated headline', "this pull's copy wins")
  assert.equal(updated.is_287g, true)
})

test('a story carried from an earlier pull and pulled again under another link is current, not archived', () => {
  const kept = keepHistory([a('Sheriff signs agreement - Daily', 'https://news.google.com/x', '2026-11-01', { redirect: true })], [a('Sheriff signs agreement', 'https://daily.example/s', '2026-11-01')])
  assert.deepEqual(kept.map((x) => [x.url, x.archived]), [['https://daily.example/s', undefined]])
})

test('with no previous pool, nothing is archived', () => {
  assert.equal(keepHistory([a('A story', 'https://a.example/a', '2026-11-01')]).some((x) => x.archived), false)
})
