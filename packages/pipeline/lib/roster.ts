import { editDistance } from './editDistance.ts'

export interface RosterRow {
  models: Set<string>
  name: string
  state: string
  county: string | null
  agency_type: string | null
  signed_date: string | null
  model_signed: Record<string, string>
}

export interface Snapshot<R extends RosterRow = RosterRow> {
  date: string
  agencies: Map<string, R>
}

export interface HistoryEvent {
  date: string      // YYYY-MM-DD
  added: string[]   // models that appeared since prior sample
  removed: string[] // models that disappeared since prior sample
}

export const STATE_ABBREVS: Record<string, string> = {
  ALABAMA: 'AL', ALASKA: 'AK', ARIZONA: 'AZ', ARKANSAS: 'AR',
  CALIFORNIA: 'CA', COLORADO: 'CO', CONNECTICUT: 'CT', DELAWARE: 'DE',
  FLORIDA: 'FL', GEORGIA: 'GA', HAWAII: 'HI', IDAHO: 'ID',
  ILLINOIS: 'IL', INDIANA: 'IN', IOWA: 'IA', KANSAS: 'KS',
  KENTUCKY: 'KY', LOUISIANA: 'LA', MAINE: 'ME', MARYLAND: 'MD',
  MASSACHUSETTS: 'MA', MICHIGAN: 'MI', MINNESOTA: 'MN', MISSISSIPPI: 'MS',
  MISSOURI: 'MO', MONTANA: 'MT', NEBRASKA: 'NE', NEVADA: 'NV',
  'NEW HAMPSHIRE': 'NH', 'NEW JERSEY': 'NJ', 'NEW MEXICO': 'NM', 'NEW YORK': 'NY',
  'NORTH CAROLINA': 'NC', 'NORTH DAKOTA': 'ND', OHIO: 'OH', OKLAHOMA: 'OK',
  OREGON: 'OR', PENNSYLVANIA: 'PA', 'RHODE ISLAND': 'RI', 'SOUTH CAROLINA': 'SC',
  'SOUTH DAKOTA': 'SD', TENNESSEE: 'TN', TEXAS: 'TX', UTAH: 'UT',
  VERMONT: 'VT', VIRGINIA: 'VA', WASHINGTON: 'WA', 'WEST VIRGINIA': 'WV',
  WISCONSIN: 'WI', WYOMING: 'WY', 'DISTRICT OF COLUMBIA': 'DC',
  'PUERTO RICO': 'PR', GUAM: 'GU', 'VIRGIN ISLANDS': 'VI',
  'AMERICAN SAMOA': 'AS', 'NORTHERN MARIANA ISLANDS': 'MP',
}

export const STATE_FULL_BY_ABBR: Record<string, string> = Object.fromEntries(
  Object.entries(STATE_ABBREVS).map(([full, ab]) => [ab, full.toLowerCase()]),
)

// Stable cross-snapshot key: lowercase, alphanumeric only
export function historyKey(name: string, state: string): string {
  const normalized = name.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim()
  return `${state.toUpperCase()}\x00${normalized}`
}

// Aggressive canonical form for identity matching (more folding than historyKey):
// hyphens → space, &/. /' normalized, common abbreviations expanded.
export function canonName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[.'’,/]/g, ' ')
    .replace(/-/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/\bft\b/g, 'fort')
    .replace(/\bst\b/g, 'saint')
    .replace(/\bste\b/g, 'sainte')
    .replace(/\btwp\b/g, 'township')
    .replace(/\bdept\b/g, 'department')
    .replace(/\bpd\b/g, 'police department')
    .replace(/\bbocc\b/g, 'board of county commissioners')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Generic agency words dropped so the distinctive part (the place / qualifier)
// can be compared on its own.
const RENAME_FILLER = new Set([
  'police', 'department', 'sheriffs', 'sheriff', 'office', 'of', 'the', 'county',
  'city', 'town', 'village', 'borough', 'services', 'service', 'public', 'safety',
  'division', 'corrections', 'correctional', 'board', 'commissioners', 'detention',
  'center', 'dps', 'authority', 'and', 'district',
])
export function distinctiveTokens(name: string): Set<string> {
  return new Set(canonName(name).split(' ').filter((w) => w && !RENAME_FILLER.has(w)))
}
export const sameSet = (a: Set<string>, b: Set<string>): boolean =>
  a.size === b.size && [...a].every((x) => b.has(x))

const HANDOFF_FILLER = new Set([
  's', 'police', 'department', 'sheriffs', 'sheriff', 'office', 'of', 'the', 'county', 'city',
  'town', 'village', 'borough', 'services', 'service', 'public', 'safety', 'division', 'corrections',
  'correctional', 'board', 'commissioners', 'detention', 'center', 'dps', 'authority', 'and',
  'district', 'so', 'constable', 'constables', 'state', 'jail', 'thp', 'trustees', 'facility',
  'prison', 'patrol',
])
export const handoffToks = (name: string): Set<string> =>
  new Set(canonName(name).split(' ').filter((w) => w && !HANDOFF_FILLER.has(w)))
export const jaccard = (a: Set<string>, b: Set<string>): number => {
  const inter = [...a].filter((x) => b.has(x)).length
  const union = new Set([...a, ...b]).size
  return union ? inter / union : 0
}
export function stripStatePrefix(canon: string, state: string): string {
  const sn = STATE_FULL_BY_ABBR[state]
  return sn && canon.startsWith(sn + ' ') ? canon.slice(sn.length + 1) : canon
}
// Name guard on a handoff: distinctive-token overlap, a small typo, or a bare
// state-prefix addition ("Department of Corrections" → "Virginia Department …").
export function handoffNameMatch(x: RosterRow, y: RosterRow): boolean {
  if (jaccard(handoffToks(x.name), handoffToks(y.name)) >= 0.3) return true
  const cx = canonName(x.name), cy = canonName(y.name)
  if (editDistance(cx, cy) <= 3) return true
  const sx = stripStatePrefix(cx, x.state)
  return !!sx && sx === stripStatePrefix(cy, y.state)
}

// Events are dated by snapshot date, and the spring-2025 archive holds up to
// seven captures a day. A row that appeared in the morning capture and was gone
// by night was then added and removed on the same date (#442). The last capture
// is what the roster said that day. Input and output are oldest-first.
export function lastCapturePerDate<S extends { date: string }>(snapshots: S[]): S[] {
  return snapshots.filter((s, i) => snapshots[i + 1]?.date !== s.date)
}

const sameModels = (a: Set<string>, b: Set<string>): boolean => a.size > 0 && sameSet(a, b)

// Rows ICE printed once, mangled: listed in a single snapshot, in a one-snapshot
// hole in another agency's listing in the same state, with that agency's models
// and signing date. On 2024-12-10 ice.gov's roster table read "Waria-labelon
// County Sheriff's Office" (an alt → aria-label replacement run over "Walton")
// while Walton was missing from it (#442). Returns garbled key → the agency it
// stands for. Two candidates is no answer, and the row stays as it is.
export function garbledRows(snapshots: Snapshot[]): Map<string, string> {
  const seen = new Map<string, number[]>()
  snapshots.forEach((s, i) => {
    for (const k of s.agencies.keys()) {
      const idx = seen.get(k)
      if (idx) idx.push(i)
      else seen.set(k, [i])
    }
  })
  const out = new Map<string, string>()
  for (const [k, idx] of seen) {
    const i = idx[0]
    if (idx.length !== 1 || i === 0 || i === snapshots.length - 1) continue
    const x = snapshots[i].agencies.get(k)!
    if (!x.signed_date) continue
    const matches = [...snapshots[i - 1].agencies].filter(
      ([yk, y]) =>
        y.state === x.state &&
        !snapshots[i].agencies.has(yk) &&
        snapshots[i + 1].agencies.has(yk) &&
        y.signed_date === x.signed_date &&
        sameModels(y.models, x.models),
    )
    if (matches.length === 1) out.set(k, matches[0][0])
  }
  return out
}

// Distinctive words cut to six letters, the state's own name left out, so
// "Agriculture" meets "Agricultural" and "Florida" meets nothing.
function stems(row: RosterRow): Set<string> {
  const state = new Set((STATE_FULL_BY_ABBR[row.state] ?? '').split(' '))
  return new Set([...handoffToks(row.name)].filter((w) => w.length >= 5 && !state.has(w)).map((w) => w.slice(0, 6)))
}
// "#NA" and "N/A" fold to "na", which is no county.
const countyOf = (row: RosterRow): string => {
  const c = (row.county ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
  return c.length > 2 ? c : ''
}

// The agencies that may be the one the agency at `key` became when it left
// the roster after snapshot lastIdx, for the renames the name tiers miss (#442):
//  - its law-enforcement division, listed when it drops: the old name plus a
//    qualifier ("Florida Department of Environmental Protection, Division of
//    Law Enforcement"), holding one of its models;
//  - a new listing in the same or the next snapshot, same state, holding one of
//    its models under the same signing date, with a similar name, a shared word
//    stem or the same county ("Florida Department of Agriculture" → "Office of
//    Agricultural Law Enforcement", "Freedom County" → "Freeborn County").
// firstIdx is each key's first snapshot. The caller folds only a sole candidate.
export function renamedAs(snapshots: Snapshot[], firstIdx: Map<string, number>, key: string, lastIdx: number): string[] {
  const r = lastIdx + 1
  const x = snapshots[lastIdx].agencies.get(key)!
  const cx = canonName(x.name)
  const shares = (y: RosterRow) => [...x.models].some((m) => y.models.has(m))
  const out = new Set<string>()
  for (const j of [r, r + 1]) {
    for (const [yk, y] of snapshots[j]?.agencies ?? []) {
      if (yk === key || y.state !== x.state || !shares(y)) continue
      if (j === r && canonName(y.name).startsWith(cx + ' ')) {
        out.add(yk)
        continue
      }
      if (firstIdx.get(yk) !== j) continue
      if (![...x.models].some((m) => y.models.has(m) && !!x.model_signed[m] && x.model_signed[m] === y.model_signed[m])) continue
      const ys = stems(y)
      if (handoffNameMatch(x, y) || [...stems(x)].some((s) => ys.has(s)) || (!!countyOf(x) && countyOf(x) === countyOf(y))) out.add(yk)
    }
  }
  return [...out]
}

// Derive per-agency history: only record dates where the model set changed.
// Takes an alias group (one canonical key plus any pre-rename keys merged into
// it) and unions their models per snapshot, so a relabel doesn't read as a
// drop-then-re-add. The groups never overlap in time, so the union is clean.
//
// An absence the agency comes back from is bridged with the models it had, so
// it is not a removal and a re-add (#442), when it is shorter than minAbsent
// snapshots (the 1–2 snapshot blip that leaves a currently missing agency
// pending rather than departed, #245) or when the agency returns holding a
// model under the signing date it had before: the same agreement, which ICE's
// file left out for a while (Union County NC, ten days in October 2026). A
// return under a new date is a departure and a new agreement.
export function buildHistory(snapshots: Snapshot[], keys: Set<string>, minAbsent = 1): HistoryEvent[] {
  const signed: Record<string, string>[] = []
  const held: (Set<string> | null)[] = snapshots.map((snap, i) => {
    let listed = false
    const models = new Set<string>()
    signed[i] = {}
    for (const k of keys) {
      const obs = snap.agencies.get(k)
      if (!obs) continue
      listed = true
      for (const m of obs.models) models.add(m)
      Object.assign(signed[i], obs.model_signed)
    }
    return listed ? models : null
  })
  const sameAgreement = (a: number, b: number) => [...held[a]!].some((m) => held[b]!.has(m) && !!signed[a][m] && signed[a][m] === signed[b][m])
  for (let i = 1; i < held.length; i++) {
    if (held[i] || !held[i - 1]) continue
    let j = i
    while (j < held.length && !held[j]) j++
    if (j < held.length && (j - i < minAbsent || sameAgreement(i - 1, j))) held.fill(held[i - 1], i, j)
    i = j
  }
  const events: HistoryEvent[] = []
  let prev = new Set<string>()
  snapshots.forEach((snap, i) => {
    const curr = held[i] ?? new Set<string>()
    const added = [...curr].filter((m) => !prev.has(m))
    const removed = [...prev].filter((m) => !curr.has(m))
    if (added.length || removed.length) {
      events.push({ date: snap.date, added, removed })
    }
    prev = curr
  })
  return events
}

export interface RosterRecord {
  slug: string
  first_seen_date: string | null
  terminated_date: string | null
  history: HistoryEvent[]
}

// What the published roster events must satisfy, as a list of what breaks it
// (#442). An agency is added on the first snapshot that lists it and removed
// on the first without it, so no date can be both, and a departure's date is
// its history's drop to no models.
export function rosterEventProblems(active: RosterRecord[], terminated: RosterRecord[], pending: RosterRecord[]): string[] {
  const problems: string[] = []
  const heldAfter = (a: RosterRecord): Set<string> => {
    const held = new Set<string>()
    for (const h of a.history) {
      for (const m of h.removed) held.delete(m)
      for (const m of h.added) held.add(m)
    }
    return held
  }
  for (const a of [...active, ...terminated, ...pending]) {
    for (let i = 1; i < a.history.length; i++)
      if (a.history[i].date <= a.history[i - 1].date) problems.push(`${a.slug}: history events out of order or on one date (${a.history[i - 1].date}, ${a.history[i].date})`)
  }
  for (const a of terminated) {
    const last = a.history.at(-1)
    if (!a.terminated_date) problems.push(`${a.slug}: terminated without a terminated_date`)
    else if (a.first_seen_date && a.terminated_date <= a.first_seen_date) problems.push(`${a.slug}: added ${a.first_seen_date} and removed ${a.terminated_date}`)
    if (!last || last.date !== a.terminated_date || heldAfter(a).size) problems.push(`${a.slug}: terminated_date ${a.terminated_date} is not its history's drop to no models (${last?.date ?? 'no history'})`)
  }
  for (const a of [...active, ...pending]) if (a.terminated_date) problems.push(`${a.slug}: terminated_date ${a.terminated_date} on an agency still listed or pending`)
  for (const a of pending) if (heldAfter(a).size) problems.push(`${a.slug}: pending, but its history still holds ${[...heldAfter(a)].join(', ')}`)
  return problems
}
