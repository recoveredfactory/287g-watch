import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { STATE_NAMES } from '../states'
import { SOURCES } from './sources'

export interface ElectionsAgency {
  slug: string
  name: string
  state: string
  agency_type: string
  county_fips: string | null
  // Who signed the MOA for the agency, as extracted from the PDF (null outside CI, where the extracts live).
  lea_signer_name: string | null
  contact_website: string | null
}

const VOTES_PATH = fileURLToPath(new URL('../data/countypres_2024.csv', import.meta.url))
const SHERIFFS_PATH = fileURLToPath(new URL('../data/sheriff_elections_2026.yaml', import.meta.url))
const CANDIDATES_PATH = fileURLToPath(new URL('../data/sheriff_candidates_2026.csv', import.meta.url))
// Wayback Machine copies of the cited documents, written by archive-election-sources.ts.
const ARCHIVE_PATH = fileURLToPath(new URL('../data/election_source_archive.csv', import.meta.url))
const ARCHIVE_HEADER = ['url', 'archived_url', 'archived_at']

const VOTES_HEADER = [
  'state', 'county_name', 'year', 'state_po', 'county_fips', 'office',
  'candidate', 'party', 'candidatevotes', 'totalvotes', 'version', 'mode',
]
const TRUMP = 'DONALD J TRUMP'
const HARRIS = 'KAMALA D HARRIS'
const MIN_COUNTIES = 3100
// A roster county the election data cannot find means the two FIPS vocabularies have drifted apart.
const MAX_UNMATCHED_SHARE = 0.01
const NOT_STATES = new Set(['DC', 'GU', 'MP'])

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++ }
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field); field = ''
      if (row.some((f) => f !== '')) rows.push(row)
      row = []
    } else field += c
  }
  row.push(field)
  if (row.some((f) => f !== '')) rows.push(row)
  return rows
}

export type CountyVote = { state: string; trump: number; harris: number; total: number }

function voteCount(raw: string, label: string): number {
  if (!/^\d+$/.test(raw)) throw new Error(`county votes: unreadable vote count "${raw}" in ${label}`)
  return Number(raw)
}

export function buildCountyVotes() {
  const [header, ...body] = parseCsv(readFileSync(VOTES_PATH, 'utf8'))
  if (header.join('|') !== VOTES_HEADER.join('|')) throw new Error(`county votes: header changed:\n${header.join(' | ')}`)

  const byFips = new Map<string, string[][]>()
  const versions = new Set<string>()
  for (const r of body) {
    if (r[2] !== '2024' || r[5] !== 'US PRESIDENT') throw new Error(`county votes: expected 2024 presidential rows only, got ${r.join(',')}`)
    const fips = r[4].padStart(5, '0')
    byFips.set(fips, [...(byFips.get(fips) ?? []), r])
    versions.add(r[10])
  }

  const counties: Record<string, CountyVote> = {}
  for (const [fips, rows] of byFips) {
    // Counties report a TOTAL, or one unlabelled set of rows; the rest are partial slices of a TOTAL.
    const totals = rows.filter((r) => r[11] === 'TOTAL')
    const chosen = totals.length > 0 ? totals : rows
    if (totals.length === 0 && new Set(rows.map((r) => r[11])).size > 1) {
      throw new Error(`county votes: ${fips} (${rows[0][3]} ${rows[0][1]}) has several modes and no TOTAL`)
    }
    const label = `${fips} (${rows[0][3]} ${rows[0][1]})`
    if (!STATE_NAMES[rows[0][3]]) throw new Error(`county votes: unknown state in ${label}`)
    const totalVotes = new Set(chosen.map((r) => r[9]))
    if (totalVotes.size !== 1) throw new Error(`county votes: ${label} has more than one total`)
    const total = voteCount([...totalVotes][0], `${label} total`)
    const sum = (candidate: string) => {
      const mine = chosen.filter((r) => r[6] === candidate)
      if (mine.length === 0) throw new Error(`county votes: ${label} has no rows for ${candidate}`)
      return mine.reduce((s, r) => s + voteCount(r[8], `${label} ${candidate}`), 0)
    }
    const trump = sum(TRUMP)
    const harris = sum(HARRIS)
    if (total === 0 || trump + harris > total) throw new Error(`county votes: ${label} has ${trump} + ${harris} votes of ${total}`)
    counties[fips] = { state: rows[0][3], trump, harris, total }
  }
  if (Object.keys(counties).length < MIN_COUNTIES) {
    throw new Error(`county votes: only ${Object.keys(counties).length} counties (expected at least ${MIN_COUNTIES})`)
  }
  if (versions.size !== 1) throw new Error(`county votes: several file versions: ${[...versions].join(', ')}`)

  return {
    source: {
      publisher: SOURCES.mit_election_lab.publisher,
      title: SOURCES.mit_election_lab.title,
      url: SOURCES.mit_election_lab.url,
      license: SOURCES.mit_election_lab.license.name,
      version: [...versions][0],
    },
    counties,
  }
}

// `how` is for decided races: a primary majority (the default) or a sole qualified candidate.
type CountyRef = { county: string; fips: string; date?: string; note?: string; how?: 'majority' | 'sole' }
// `archived`: the Wayback Machine copy, where one has been taken.
type Citation = { title: string; url: string; retrieved: string; archived?: string }
const DECIDED_HOW = ['majority', 'sole']

function readArchive(): Map<string, string> {
  const [header, ...rows] = parseCsv(readFileSync(ARCHIVE_PATH, 'utf8'))
  if (header.join('|') !== ARCHIVE_HEADER.join('|')) throw new Error(`election source archive: header changed:\n${header.join(' | ')}`)
  return new Map(rows.map((r) => {
    if (!/^https:\/\/web\.archive\.org\/web\/\d{14}\//.test(r[1])) throw new Error(`election source archive: "${r[1]}" is not a Wayback Machine URL`)
    return [r[0], r[1]]
  }))
}
const withArchive = (archive: Map<string, string>, cite: Citation): Citation => {
  const archived = archive.get(cite.url)
  return archived ? { ...cite, archived } : cite
}
type StateRule = {
  rule: 'all' | 'counties' | 'none' | 'not_elected'
  except?: CountyRef[]
  counties?: CountyRef[]
  special?: CountyRef[]
  // Counties whose race was settled before Election Day (a primary majority); `date` is when.
  decided?: CountyRef[]
  // Counties whose Election Day race produced no majority and goes to a runoff; `date` is the runoff.
  runoff?: CountyRef[]
  date?: string
  // Unopposed candidates are declared elected and left off the ballot (Arkansas).
  unopposed_off_ballot?: boolean
  source?: Citation
  // Where a voter in this state looks up their ballot or polling place.
  voter_info?: Citation
  note?: string
}
type SheriffsFile = {
  source: { publisher: string; author: string; title: string; url: string; published: string; updated: string; retrieved: string }
  election_day: string
  states: Record<string, StateRule>
}

export type SheriffElection = {
  status: 'on_ballot' | 'special' | 'decided' | 'none' | 'not_elected'
  date: string | null
  unopposed_off_ballot: boolean
  how?: 'majority' | 'sole'
  // The runoff date, where Election Day produced no majority (Arkansas, Ark. Code § 7-5-106).
  runoff?: string
}

const isoDate = (s: unknown, label: string) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`sheriff elections: ${label} is not a YYYY-MM-DD date`)
  return s
}

function readSheriffRules(counties: Record<string, CountyVote>): SheriffsFile {
  const doc = parseYaml(readFileSync(SHERIFFS_PATH, 'utf8')) as SheriffsFile
  for (const k of ['publisher', 'author', 'title', 'url'] as const) {
    if (!doc.source?.[k]) throw new Error(`sheriff elections: source.${k} is missing`)
  }
  for (const k of ['published', 'updated', 'retrieved'] as const) isoDate(doc.source[k], `source.${k}`)
  isoDate(doc.election_day, 'election_day')

  const RULES = ['all', 'counties', 'none', 'not_elected']
  const LISTS: Record<StateRule['rule'], (keyof StateRule)[]> = {
    all: ['except', 'decided', 'runoff'],
    counties: ['counties', 'decided', 'runoff'],
    none: ['special'],
    not_elected: [],
  }
  for (const abbr of Object.keys(STATE_NAMES).filter((a) => !NOT_STATES.has(a))) {
    if (!doc.states?.[abbr]) throw new Error(`sheriff elections: no entry for ${abbr}`)
  }
  for (const [abbr, rule] of Object.entries(doc.states)) {
    if (!STATE_NAMES[abbr]) throw new Error(`sheriff elections: unknown state ${abbr}`)
    if (!RULES.includes(rule.rule)) throw new Error(`sheriff elections: ${abbr} has unknown rule "${rule.rule}"`)
    if (rule.date) isoDate(rule.date, `${abbr}.date`)
    for (const field of ['source', 'voter_info'] as const) {
      const cite = rule[field]
      if (!cite) continue
      if (!cite.title || !cite.url) throw new Error(`sheriff elections: ${abbr}.${field} needs a title and a url`)
      isoDate(cite.retrieved, `${abbr}.${field}.retrieved`)
    }
    const own = LISTS[rule.rule]
    for (const list of ['except', 'counties', 'special', 'decided', 'runoff'] as const) {
      if (rule[list] && !own.includes(list)) throw new Error(`sheriff elections: ${abbr} has "${list}" under rule ${rule.rule}`)
    }
    if (rule.rule === 'counties' && !rule.counties?.length) throw new Error(`sheriff elections: ${abbr} lists no counties`)
    for (const list of own) {
      for (const ref of (rule[list] as CountyRef[] | undefined) ?? []) {
        if (counties[ref.fips]?.state !== abbr) throw new Error(`sheriff elections: ${abbr} ${ref.county} has FIPS ${ref.fips}, which is not a ${abbr} county in the election data`)
        if (list === 'decided' || list === 'runoff' || ref.date) isoDate(ref.date, `${abbr} ${ref.county} (${list}) date`)
        if (ref.how !== undefined && (list !== 'decided' || !DECIDED_HOW.includes(ref.how))) throw new Error(`sheriff elections: ${abbr} ${ref.county} (${list}) has how "${ref.how}"`)
      }
    }
  }
  return doc
}

const isSheriffsOffice = (a: ElectionsAgency) => a.agency_type === 'County' && /\bsheriff/i.test(a.name)

function sheriffElectionFor(rule: StateRule, electionDay: string, fips: string | null): SheriffElection | null {
  const election = scheduledFor(rule, electionDay, fips)
  const runoff = fips ? rule.runoff?.find((c) => c.fips === fips) : undefined
  if (!runoff) return election
  // A runoff follows a race that was held, so anything else is a mistake in the schedule file.
  if (election?.status !== 'on_ballot') throw new Error(`sheriff elections: ${runoff.county} (${fips}) has a runoff but the schedule says "${election?.status ?? 'unknown'}"`)
  return { ...election, runoff: runoff.date! }
}

function scheduledFor(rule: StateRule, electionDay: string, fips: string | null): SheriffElection | null {
  const find = (list?: CountyRef[]) => (fips ? (list ?? []).find((c) => c.fips === fips) ?? null : null)
  const listed = (list?: CountyRef[]) => (fips ? (list ?? []).some((c) => c.fips === fips) : null)
  const unopposedOffBallot = rule.unopposed_off_ballot === true
  const onBallot: SheriffElection = { status: 'on_ballot', date: rule.date ?? electionDay, unopposed_off_ballot: unopposedOffBallot }
  const none: SheriffElection = { status: 'none', date: null, unopposed_off_ballot: false }
  const decided = find(rule.decided)
  if (decided) return { status: 'decided', date: decided.date!, unopposed_off_ballot: false, how: decided.how ?? 'majority' }
  switch (rule.rule) {
    case 'not_elected':
      return { status: 'not_elected', date: null, unopposed_off_ballot: false }
    case 'all': {
      if (!rule.except?.length) return onBallot
      const excluded = listed(rule.except)
      return excluded === null ? null : excluded ? none : onBallot
    }
    case 'counties': {
      const inCounties = listed(rule.counties)
      return inCounties === null ? null : inCounties ? onBallot : none
    }
    case 'none': {
      if (!rule.special?.length) return none
      if (!fips) return null
      const special = find(rule.special)
      return special ? { status: 'special', date: special.date ?? null, unopposed_off_ballot: false } : none
    }
  }
}

const CANDIDATES_HEADER = ['fips', 'state', 'county', 'contest_date', 'name', 'party', 'status', 'source_title', 'source_url', 'retrieved', 'signed_moa']
const PARTIES = ['R', 'D', 'LIB', 'GRN', 'CON', 'IND', 'UNA', 'NP', 'OTH'] as const
// `nominee`: a party's nominee from primary results, on file because the county has not published its ballot.
// `advanced`: one of the two who go to a runoff after an Election Day with no majority.
const CANDIDATE_STATUSES = ['candidate', 'unopposed', 'nominee', 'winner', 'defeated', 'advanced'] as const
// `signed_moa` in the file is a hand override of the name match: yes, no, or blank for the match.
const SIGNED_OVERRIDES = ['', 'yes', 'no']
type CandidateRow = { name: string; party: (typeof PARTIES)[number] | null; status: (typeof CANDIDATE_STATUSES)[number]; signedOverride: string }
export type Candidate = Omit<CandidateRow, 'signedOverride'> & { signed_moa: boolean }
type CountyRows = { contest_date: string; rows: CandidateRow[]; source: Citation }
// `partial`: the rows are nominees from primary results, not the county's ballot, so names may be missing.
export type CountyCandidates = { contest_date: string; candidates: Candidate[]; partial: boolean; source: Citation }

// One row per candidate; every row for a county cites the same official list.
function readCandidates(): Record<string, CountyRows> {
  const [header, ...body] = parseCsv(readFileSync(CANDIDATES_PATH, 'utf8'))
  if (header.join('|') !== CANDIDATES_HEADER.join('|')) throw new Error(`sheriff candidates: header changed:\n${header.join(' | ')}`)
  const byFips: Record<string, CountyRows> = {}
  body.forEach((r, i) => {
    const [fips, state, county, contestDate, name, party, status, sourceTitle, sourceUrl, retrieved, signedOverride] = r.map((v) => v.trim())
    const label = `sheriff candidates row ${i + 2} (${county}, ${state})`
    if (!/^\d{5}$/.test(fips)) throw new Error(`${label}: fips "${fips}" is not five digits`)
    if (!STATE_NAMES[state]) throw new Error(`${label}: unknown state`)
    if (!name) throw new Error(`${label}: no name`)
    if (party && !(PARTIES as readonly string[]).includes(party)) throw new Error(`${label}: unknown party "${party}"`)
    if (!(CANDIDATE_STATUSES as readonly string[]).includes(status)) throw new Error(`${label}: unknown status "${status}"`)
    if (!SIGNED_OVERRIDES.includes(signedOverride)) throw new Error(`${label}: signed_moa "${signedOverride}" is not yes, no or blank`)
    if (!sourceTitle || !sourceUrl) throw new Error(`${label}: no source`)
    isoDate(contestDate, `${label} contest_date`)
    isoDate(retrieved, `${label} retrieved`)
    const entry = (byFips[fips] ??= { contest_date: contestDate, rows: [], source: { title: sourceTitle, url: sourceUrl, retrieved } })
    if (entry.contest_date !== contestDate || entry.source.url !== sourceUrl) throw new Error(`${label}: differs from the county's other rows in date or source`)
    entry.rows.push({ name, party: (party || null) as CandidateRow['party'], status: status as CandidateRow['status'], signedOverride })
  })
  for (const [fips, entry] of Object.entries(byFips)) {
    const unopposed = entry.rows.filter((c) => c.status === 'unopposed').length
    if (unopposed > 0 && entry.rows.length !== 1) throw new Error(`sheriff candidates: ${fips} has an unopposed candidate among ${entry.rows.length}`)
    const nominees = entry.rows.filter((c) => c.status === 'nominee').length
    if (nominees > 0 && nominees !== entry.rows.length) throw new Error(`sheriff candidates: ${fips} mixes nominees from primary results with a ballot list`)
    const advanced = entry.rows.filter((c) => c.status === 'advanced').length
    if (advanced > 0 && advanced !== 2) throw new Error(`sheriff candidates: ${fips} sends ${advanced} candidates to a runoff; a runoff is between two`)
  }
  return byFips
}

// Does the MOA signer's name, as extracted from the PDF, name this candidate? Last names must agree
// and a given name must agree, allowing an initial, a nickname, or one typo in a longer name.
const NAME_NOISE = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'sheriff', 'chief', 'constable', 'hon', 'dr', 'mr', 'mrs', 'ms', 'col', 'capt', 'major', 'lt', 'sgt'])
const NICKNAMES: string[][] = [
  ['william', 'bill', 'billy', 'will', 'willie'], ['robert', 'bob', 'bobby', 'rob', 'robbie', 'bert'], ['james', 'jim', 'jimmy', 'jamie'],
  ['john', 'johnny', 'jack'], ['joseph', 'joe', 'joey'], ['michael', 'mike', 'mikey'], ['christopher', 'chris'], ['stephen', 'steven', 'steve'],
  ['richard', 'rick', 'ricky', 'dick', 'rich'], ['thomas', 'tom', 'tommy'], ['charles', 'charlie', 'chuck'],
  ['edward', 'ed', 'eddie'], ['daniel', 'dan', 'danny'], ['david', 'dave'], ['anthony', 'tony'], ['ronald', 'ron', 'ronnie'],
  ['donald', 'don', 'donnie'], ['kenneth', 'ken', 'kenny'], ['timothy', 'tim'], ['jeffrey', 'jeff'], ['matthew', 'matt'],
  ['andrew', 'andy', 'drew'], ['patrick', 'pat'], ['lawrence', 'larry'], ['gerald', 'jerry'], ['jonathan', 'jon'], ['benjamin', 'ben'],
  ['samuel', 'sam'], ['nicholas', 'nick'], ['gregory', 'greg'], ['douglas', 'doug'], ['raymond', 'ray'], ['terrence', 'terry'],
  ['randall', 'randy'], ['russell', 'russ', 'rusty'], ['frederick', 'fred'], ['leonard', 'leo', 'len'],
  ['elizabeth', 'liz', 'beth'], ['katherine', 'kathy', 'kate', 'katie'], ['margaret', 'peggy', 'maggie'], ['deborah', 'deb', 'debbie'],
  ['jennifer', 'jen', 'jenny'], ['patricia', 'pat', 'patty', 'tricia'], ['rebecca', 'becky'], ['susan', 'sue'], ['rosemary', 'rosie'],
]
const NAME_GROUP = new Map(NICKNAMES.flatMap((group, i) => group.map((n) => [n, i] as const)))
const nameTokens = (name: string) =>
  name.replace(/["“”]([^"“”]+)["“”]/g, ' $1 ').replace(/\([^)]*\)/g, ' ').toLowerCase().split(/[^a-z]+/).filter((t) => t && !NAME_NOISE.has(t))
// One substitution, one dropped or added letter, or two adjacent letters swapped, in a name of six letters or more.
const oneTypo = (a: string, b: string) => {
  if (Math.min(a.length, b.length) < 6) return false
  if (a.length === b.length) {
    const diff = [...a].map((ch, i) => i).filter((i) => a[i] !== b[i])
    return diff.length === 1 || (diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]])
  }
  if (Math.abs(a.length - b.length) !== 1) return false
  const [long, short] = a.length > b.length ? [a, b] : [b, a]
  const i = [...short].findIndex((ch, k) => ch !== long[k])
  return i === -1 || long.slice(0, i) + long.slice(i + 1) === short
}
const sameToken = (a: string, b: string) =>
  a === b || (a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b))
  || (NAME_GROUP.has(a) && NAME_GROUP.get(a) === NAME_GROUP.get(b))
  || oneTypo(a, b)
export function namesMatch(signer: string, candidate: string): boolean {
  const s = nameTokens(signer), c = nameTokens(candidate)
  if (s.length < 2 || c.length < 2 || !sameToken(s[s.length - 1], c[c.length - 1])) return false
  return s.slice(0, -1).some((x) => c.slice(0, -1).some((y) => sameToken(x, y)))
}

// The county's sheriff's office, where it is on the roster, so other agencies in the county can link to it.
export type SheriffOffice = { slug: string; name: string; website: string | null }
export type CountyElection = { election: SheriffElection; candidates: CountyCandidates | null; office: SheriffOffice | null }

// `active` names the agencies on the current roster; ended and pending ones still get a county race
// for their own pages but are never offered as the county's sheriff's office.
export function buildElections(agencies: ElectionsAgency[], active: Set<string>) {
  const votes = buildCountyVotes()
  const sheriffs = readSheriffRules(votes.counties)
  const candidates = readCandidates()
  const archive = readArchive()

  const withCounty = agencies.filter((a) => a.county_fips)
  const unmatched = withCounty.filter((a) => !votes.counties[a.county_fips!])
  if (unmatched.length > withCounty.length * MAX_UNMATCHED_SHARE) {
    throw new Error(`elections: ${unmatched.length} of ${withCounty.length} agencies have a county FIPS the election data does not know (${unmatched.slice(0, 5).map((a) => `${a.name} ${a.county_fips}`).join('; ')})`)
  }

  const sheriffAgencies: Record<string, SheriffElection> = {}
  let unresolved = 0
  const offices = agencies.filter((a) => isSheriffsOffice(a) && !NOT_STATES.has(a.state))
  for (const a of offices) {
    const election = sheriffElectionFor(sheriffs.states[a.state], sheriffs.election_day, a.county_fips)
    if (election) sheriffAgencies[a.slug] = election
    else unresolved++
  }

  // The sheriff's race by county, for every county an agency sits in: a city department's page
  // shows its county sheriff's race too, since its residents vote in it.
  const counties: Record<string, CountyElection> = {}
  for (const a of agencies) {
    if (!a.county_fips || counties[a.county_fips] || NOT_STATES.has(a.state)) continue
    const election = sheriffElectionFor(sheriffs.states[a.state], sheriffs.election_day, a.county_fips)!
    counties[a.county_fips] = { election, candidates: null, office: null }
  }
  for (const a of offices) {
    if (!active.has(a.slug)) continue
    const county = a.county_fips ? counties[a.county_fips] : undefined
    // Two roster records for one office (Waukesha, WI): keep the first, or the one with a website.
    if (county && (!county.office || (!county.office.website && a.contact_website))) {
      county.office = { slug: a.slug, name: a.name, website: a.contact_website }
    }
  }
  // The MOA signers of the sheriff's offices in each county, so a candidate who signed can be marked.
  const signersByFips = new Map<string, string[]>()
  for (const a of offices) {
    if (!a.county_fips || !a.lea_signer_name) continue
    signersByFips.set(a.county_fips, [...(signersByFips.get(a.county_fips) ?? []), a.lea_signer_name])
  }
  const signerMatches: string[] = []
  let signerOverrides = 0
  for (const [fips, entry] of Object.entries(candidates)) {
    const county = counties[fips]
    if (!county) continue
    if (!['on_ballot', 'special', 'decided'].includes(county.election.status)) {
      throw new Error(`sheriff candidates: ${fips} lists candidates but the schedule says "${county.election.status}"`)
    }
    if (county.election.date !== entry.contest_date) {
      throw new Error(`sheriff candidates: ${fips} is dated ${entry.contest_date} but the schedule says ${county.election.date}`)
    }
    const signers = signersByFips.get(fips) ?? []
    const matched = entry.rows.filter((c) => signers.some((s) => namesMatch(s, c.name)))
    // Two candidates matching one office's signer is a name clash, not two signers: leave it to the override.
    if (matched.length > 1) console.warn(`  signer match: ${fips} matches ${matched.map((c) => c.name).join(' and ')}; set signed_moa by hand`)
    const auto = new Set(matched.length === 1 ? matched : [])
    county.candidates = {
      contest_date: entry.contest_date,
      source: withArchive(archive, entry.source),
      partial: entry.rows.every((c) => c.status === 'nominee'),
      candidates: entry.rows.map((row) => {
        const { signedOverride, ...c } = row
        if (signedOverride) signerOverrides++
        const signed = signedOverride ? signedOverride === 'yes' : auto.has(row)
        if (signed && !signedOverride) signerMatches.push(`${fips} "${signers.find((s) => namesMatch(s, c.name))}" ↔ "${c.name}"`)
        return { ...c, signed_moa: signed }
      }),
    }
  }

  const sources: Record<string, Citation> = {}
  const voterInfo: Record<string, Citation> = {}
  for (const [abbr, rule] of Object.entries(sheriffs.states)) {
    if (rule.source) sources[abbr] = withArchive(archive, rule.source)
    if (rule.voter_info) voterInfo[abbr] = withArchive(archive, rule.voter_info)
  }
  const unarchived = [...new Set([...Object.values(candidates).map((c) => c.source.url), ...Object.values(sources).map((s) => s.url)])].filter((u) => !archive.has(u))

  const withRace = Object.values(counties).filter((c) => ['on_ballot', 'special', 'decided'].includes(c.election.status))
  const listed = withRace.filter((c) => c.candidates)
  const coverage = {
    counties_with_race: withRace.length,
    counties_with_list: listed.length,
    candidates: listed.reduce((n, c) => n + c.candidates!.candidates.length, 0),
    latest_retrieved: listed.map((c) => c.candidates!.source.retrieved).sort().at(-1) ?? null,
  }
  return {
    votes,
    sheriffs: { source: sheriffs.source, election_day: sheriffs.election_day, sources, voter_info: voterInfo, coverage, agencies: sheriffAgencies, counties },
    stats: { counties: Object.keys(votes.counties).length, withCounty: withCounty.length, unmatched, offices: offices.length, unresolved, withCandidates: listed.length, candidateRows: Object.values(candidates).reduce((n, c) => n + c.rows.length, 0), signerMatches, signerOverrides, unarchived },
  }
}

export function writeElections(outDir: string, agencies: ElectionsAgency[], active: Set<string>): void {
  const { votes, sheriffs, stats } = buildElections(agencies, active)
  writeFileSync(resolve(outDir, 'county_votes_2024.json'), JSON.stringify(votes))
  writeFileSync(resolve(outDir, 'sheriff_elections_2026.json'), JSON.stringify(sheriffs))
  const byStatus = new Map<string, number>()
  for (const e of Object.values(sheriffs.agencies)) byStatus.set(e.status, (byStatus.get(e.status) ?? 0) + 1)
  console.log(`Elections: ${stats.counties} counties with 2024 results; ${stats.withCounty - stats.unmatched.length} of ${stats.withCounty} agencies with a county FIPS have one`)
  console.log(`  ${stats.offices} sheriff's offices: ${[...byStatus].map(([k, v]) => `${v} ${k}`).join(', ')}, ${stats.unresolved} unresolved`)
  console.log(`  ${Object.keys(sheriffs.counties).length} counties with a sheriff race resolved; ${stats.withCandidates} have an official candidate list (${stats.candidateRows} candidate rows in the file, ${sheriffs.coverage.candidates} in roster counties)`)
  console.log(`  ${stats.signerMatches.length} candidates matched to an MOA signer by name, ${stats.signerOverrides} set by hand`)
  for (const m of stats.signerMatches) console.log(`    signer match: ${m}`)
  if (stats.unarchived.length) console.warn(`  ${stats.unarchived.length} cited documents have no archived copy yet (run archive-election-sources.ts)`)
  for (const a of stats.unmatched) console.warn(`  no 2024 result for ${a.name} (${a.state}, FIPS ${a.county_fips})`)
}
