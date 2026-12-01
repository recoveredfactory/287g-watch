import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildHistory, garbledRows, historyKey, lastCapturePerDate, renamedAs, rosterEventProblems, type RosterRow, type Snapshot } from './roster.ts'

const row = (name: string, state: string, models: string[], signed: string | null, over: Partial<RosterRow> = {}): RosterRow => ({
  models: new Set(models),
  name,
  state,
  county: null,
  agency_type: null,
  signed_date: signed,
  model_signed: Object.fromEntries(signed ? models.map((m) => [m, signed]) : []),
  ...over,
})

const snap = (date: string, rows: RosterRow[]): Snapshot => ({ date, agencies: new Map(rows.map((r) => [historyKey(r.name, r.state), r])) })

const TF = 'Task Force Model'
const WSO = 'Warrant Service Officer'

test('the last capture of a day stands for that day, so no agency is added and removed on one date (#442)', () => {
  const freedom = row("Freedom County Sheriff's Office", 'MN', [WSO], '2025-03-27')
  const freeborn = row("Freeborn County Sheriff's Office", 'MN', [WSO], '2025-03-27')
  const captures = [snap('2025-03-28', [freedom]), snap('2025-03-31', [freedom]), snap('2025-03-31', [freeborn]), snap('2025-04-01', [freeborn])]
  const days = lastCapturePerDate(captures)
  assert.deepEqual(days.map((s) => s.date), ['2025-03-28', '2025-03-31', '2025-04-01'])
  assert.equal(days[1], captures[2])
  const h = buildHistory(days, new Set([historyKey(freedom.name, 'MN')]))
  assert.deepEqual(h.map((e) => e.date), ['2025-03-28', '2025-03-31'])
})

test('a hole the agency returns from is bridged if short or under the same agreement; else a removal and a return (#442)', () => {
  const walton = row("Walton County Sheriff's Office", 'FL', [WSO], '2019-05-06')
  const resigned = row("Walton County Sheriff's Office", 'FL', [WSO], '2025-02-26')
  const key = new Set([historyKey(walton.name, 'FL')])
  const days = (listed: (RosterRow | null)[]) => listed.map((r, i) => snap(`2026-01-0${i + 1}`, r ? [r] : []))
  const listedOnly = [{ date: '2026-01-01', added: [WSO], removed: [] }]
  assert.deepEqual(buildHistory(days([walton, null, null, walton]), key, 3), listedOnly)
  assert.deepEqual(buildHistory(days([walton, null, null, resigned]), key, 3), listedOnly)
  assert.deepEqual(buildHistory(days([walton, null, null, null, walton]), key, 3), listedOnly)
  assert.deepEqual(buildHistory(days([walton, null, null, null, resigned]), key, 3), [
    { date: '2026-01-01', added: [WSO], removed: [] },
    { date: '2026-01-02', added: [], removed: [WSO] },
    { date: '2026-01-05', added: [WSO], removed: [] },
  ])
  // Not listed again yet: a pending agency, whose drop stays in the history.
  assert.deepEqual(buildHistory(days([walton, null]), key, 3).map((e) => e.date), ['2026-01-01', '2026-01-02'])
})

test('a row printed once in the hole of another agency with its models and signing date is that agency (#442)', () => {
  const walton = row("Walton County Sheriff's Office", 'FL', [WSO], '2019-05-06')
  const waria = row("Waria-labelon County Sheriff's Office", 'FL', [WSO], '2019-05-06')
  const bay = row("Bay County Sheriff's Office", 'FL', [WSO], '2019-05-06')
  const other = row("Other County Sheriff's Office", 'FL', [TF], '2020-01-01')
  const snaps = [snap('2024-06-27', [walton, other]), snap('2024-12-10', [waria, other]), snap('2024-12-18', [walton, other])]
  assert.deepEqual([...garbledRows(snaps)], [[historyKey(waria.name, 'FL'), historyKey(walton.name, 'FL')]])
  // A real agency listed once has no such twin.
  assert.equal(garbledRows([snap('a', [other]), snap('b', [other, walton]), snap('c', [other])]).size, 0)
  // Nor does a row whose models match but whose agreement does not: Miami-Dade's gap on 2025-08-11 is not the
  // "Office of Aggricultural Law Enforcement" typo listed that day.
  assert.equal(garbledRows([snap('a', [walton]), snap('b', [{ ...waria, signed_date: '2025-06-11' }]), snap('c', [walton])]).size, 0)
  // Two agencies missing with the same models and date: no answer.
  assert.equal(garbledRows([snap('a', [walton, bay]), snap('b', [waria]), snap('c', [walton, bay])]).size, 0)
  // Listed only in the latest snapshot is a new agency, not a garbled one.
  assert.equal(garbledRows([snap('a', [walton]), snap('b', [waria])]).size, 0)
})

test('a row refiled under another model after a blip reads as one model change', () => {
  const jem = row("Clark County Sheriff's Office", 'AR', ['Jail Enforcement Model'], '2026-04-01')
  const both = row("Clark County Sheriff's Office", 'AR', [TF, WSO], '2026-08-20')
  const h = buildHistory([snap('2026-08-15', [jem]), snap('2026-08-21', []), snap('2026-08-26', [both])], new Set([historyKey(jem.name, 'AR')]), 3)
  assert.deepEqual(h, [
    { date: '2026-08-15', added: ['Jail Enforcement Model'], removed: [] },
    { date: '2026-08-26', added: [TF, WSO], removed: ['Jail Enforcement Model'] },
  ])
})

const freedomLike = (state: string) => row("Freedom County Sheriff's Office", state, [WSO], '2025-03-27')

// Successors of `gone`, last listed with `earlier`, among `after`: the snapshot without it, then the next.
function successors(gone: RosterRow, after: RosterRow[][], earlier: RosterRow[] = []): string[] {
  const snaps = [snap('2025-01-01', [gone, ...earlier]), ...after.map((rows, i) => snap(`2025-01-0${i + 2}`, rows))]
  const firstIdx = new Map<string, number>()
  snaps.forEach((s, i) => { for (const k of s.agencies.keys()) if (!firstIdx.has(k)) firstIdx.set(k, i) })
  return renamedAs(snaps, firstIdx, historyKey(gone.name, gone.state), 0).map((k) => k.split('\x00')[1])
}

test('the renames in #442 are found', () => {
  const agriculture = row('Florida Department of Agriculture', 'FL', [TF], '2025-06-11')
  const oale = row('Office of Agricultural Law Enforcement', 'FL', [TF], '2025-06-11')
  assert.deepEqual(successors(agriculture, [[], [oale]]), ['office of agricultural law enforcement'])

  const dep = row('Florida Department of Environmental Protection', 'FL', [TF], '2025-04-24')
  const division = row('Florida Department of Environmental Protection, Division of Law Enforcement', 'FL', [TF], '2025-02-14')
  assert.deepEqual(successors(dep, [[division]], [division]), ['florida department of environmental protection division of law enforcement'])

  const dfs = row('Florida Department of Financial Services', 'FL', [TF], '2025-03-25')
  const cid = row('Florida Department of Financial Services , Criminal Investigation Division,', 'FL', [TF], '2025-07-24', { county: '#NA' })
  assert.deepEqual(successors(dfs, [[cid]], [cid]), ['florida department of financial services criminal investigation division'])

  const freedom = row("Freedom County Sheriff's Office", 'MN', [WSO], '2025-03-27', { county: 'Freedom County' })
  const freeborn = row("Freeborn County Sheriff's Office", 'MN', [WSO], '2025-03-27', { county: 'Freeborn County' })
  assert.deepEqual(successors(freedom, [[freeborn]]), ['freeborn county sheriffs office'])

  const constable = row('Tennessee State Constable 4th District', 'TN', [TF], '2025-11-04', { county: 'Polk County' })
  const polk = row('Polk County Constable District 4', 'TN', [TF], '2025-11-04', { county: 'Polk County' })
  assert.deepEqual(successors(constable, [[polk]]), ['polk county constable district 4'])
})

test('a departure next to a new agency is not a rename', () => {
  // Blountsville PD left; Blount County SO joined three days later under its own agreement.
  const blountsville = row('Blountsville Police Department', 'AL', [TF], '2025-12-08', { county: 'Blount County' })
  assert.deepEqual(successors(blountsville, [[], [row("Blount County Sheriff's Office", 'AL', [TF], '2026-01-26', { county: 'Blount County' })]]), [])
  // Same county, a new town, its own date.
  const stowe = row('Stowe Township Police Department', 'PA', [TF], '2025-12-11', { county: 'Allegheny County' })
  assert.deepEqual(successors(stowe, [[row('Versailles Borough Police Department', 'PA', [TF], '2026-09-04', { county: 'Allegheny County' })]]), [])
  // Same signing day, nothing else in common, and "#NA" is no county.
  const fwc = row('Florida Fish and Wildlife Conservation Commission', 'FL', [TF], '2025-02-14', { county: '#NA' })
  assert.deepEqual(successors(fwc, [[row('Florida Highway Patrol', 'FL', [TF], '2025-02-14', { county: '#NA' })]]), [])
  // Already on the roster: not a new listing, and not the old name plus a qualifier.
  const miami = row('Miami Police Department', 'FL', [TF], '2025-02-26')
  const north = row('North Miami Police Department', 'FL', [TF], '2025-02-26')
  assert.deepEqual(successors(miami, [[north]], [north]), [])
  // Another state, or another model.
  assert.deepEqual(successors(freedomLike('MN'), [[{ ...freedomLike('WI'), name: "Freeborn County Sheriff's Office" }]]), [])
  assert.deepEqual(successors(freedomLike('MN'), [[{ ...freedomLike('MN'), name: "Freeborn County Sheriff's Office", models: new Set([TF]) }]]), [])
})

test('the build fails on a same-day add and remove, or a departure dated off its history (#442)', () => {
  const left = (first: string, terminated: string, dropped: string) => ({
    slug: 'x',
    first_seen_date: first,
    terminated_date: terminated,
    history: [{ date: first, added: [TF], removed: [] }, { date: dropped, added: [], removed: [TF] }],
  })
  assert.deepEqual(rosterEventProblems([], [left('2026-03-01', '2026-03-14', '2026-03-14')], []), [])
  // The old rule: the last snapshot listing it (Lewisville IN, 3-13 against a drop on 3-14).
  assert.equal(rosterEventProblems([], [left('2026-03-01', '2026-03-13', '2026-03-14')], []).length, 1)
  // Listed once: added and removed the same day.
  assert.match(rosterEventProblems([], [left('2024-12-10', '2024-12-10', '2024-12-18')], [])[0], /added 2024-12-10 and removed 2024-12-10/)
  // Two captures of one day, each with an event.
  const twice = { slug: 'y', first_seen_date: '2025-03-31', terminated_date: null, history: [{ date: '2025-03-31', added: [WSO], removed: [] }, { date: '2025-03-31', added: [TF], removed: [] }] }
  assert.match(rosterEventProblems([twice], [], [])[0], /on one date/)
  // A pending agency's history ends in its drop; one that still holds a model is wrong.
  const pending = { slug: 'holland-police-department-in', first_seen_date: '2026-04-21', terminated_date: null, history: [{ date: '2026-04-21', added: [TF], removed: [] }, { date: '2026-11-19', added: [], removed: [TF] }] }
  assert.deepEqual(rosterEventProblems([], [], [pending]), [])
  assert.equal(rosterEventProblems([], [], [{ ...pending, history: pending.history.slice(0, 1) }]).length, 1)
})
