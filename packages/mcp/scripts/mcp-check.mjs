#!/usr/bin/env node
// Black-box contract check for the MCP endpoint, in both protocol dialects.
//   node scripts/mcp-check.mjs --url=http://localhost:8787/mcp   (pnpm -F mcp serve first)
//   node scripts/mcp-check.mjs --url=https://mcp.staging.287g.recoveredfactory.net/mcp
// Exits non-zero on the first failed check. Prints as_of so stale data is visible.
const url = (process.argv.find((a) => a.startsWith('--url=')) ?? '').slice(6) || 'http://localhost:8787/mcp'
const MODERN = '2026-07-28'
const LEGACY = '2025-06-18'
const TOOL_ORDER = ['search_agencies', 'get_agency', 'get_agreement_text', 'list_roster_changes', 'get_state_summary', 'list_news', 'count_agencies', 'count_ice_records', 'get_interstate', 'export_dataset', 'get_entry']
const SAMPLE = {
  search_agencies: { state: 'FL', limit: 5 },
  get_agency: { slug: 'collier-county-sheriffs-office-fl' },
  get_agreement_text: { slug: 'collier-county-sheriffs-office-fl' },
  list_roster_changes: { since: '2026-01-01', limit: 5 },
  get_state_summary: { abbr: 'FL' },
  list_news: { state: 'FL', limit: 5 },
  count_agencies: { group_by: ['state'], limit: 5 },
  count_ice_records: { record: 'detainers', group_by: ['state'], limit: 5 },
  get_interstate: { route: 'I-40' },
  export_dataset: {},
  get_entry: { id: 'model_tfm' },
}

let n = 0
let id = 0
const check = (cond, what) => {
  n++
  if (!cond) {
    console.error(`FAIL ${n}: ${what}`)
    process.exit(1)
  }
  console.log(`ok ${n}: ${what}`)
}

async function post(body, headers = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    redirect: 'manual',
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { res, text, json }
}

const legacy = (method, params) => ({ jsonrpc: '2.0', id: ++id, method, params })
const modern = (method, params = {}) => ({
  jsonrpc: '2.0',
  id: ++id,
  method,
  params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientInfo': { name: 'mcp-check', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} } },
})
const modernHeaders = (method, name) => ({ 'mcp-protocol-version': MODERN, 'mcp-method': method, ...(name ? { 'mcp-name': name } : {}) })
const envelopeOf = (result) => JSON.parse(result.content.find((c) => c.type === 'text').text)

// Transport first, so a CloudFront 403 is told apart from a protocol error.
{
  const { res, text } = await post('{}')
  check(res.status !== 403 || text.includes('jsonrpc'), `POST reaches the application, not an edge block (status ${res.status})`)
}
{
  const res = await fetch(url, { method: 'GET', redirect: 'manual' })
  check(res.status === 405 && (res.headers.get('cache-control') ?? '').includes('no-store'), 'GET answers 405 with no-store')
}
{
  const res = await fetch(url, { method: 'GET', redirect: 'manual', headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } })
  check(res.status === 302 && /\/connect$/.test(res.headers.get('location') ?? ''), `a browser GET is sent to the /connect page (status ${res.status}, ${res.headers.get('location')})`)
}
{
  const res = await fetch(new URL('/.well-known/oauth-protected-resource', url), { method: 'GET', redirect: 'manual', headers: { accept: 'text/html' } })
  check(res.status === 404, `/.well-known stays 404, even for a browser (status ${res.status})`)
}
{
  const { res } = await post(legacy('tools/list', {}), { origin: 'https://evil.example' })
  check(res.status === 403, 'a foreign Origin is refused with 403')
}

// 2025 dialect (claude.ai)
let legacyTools
{
  const init = await post(legacy('initialize', { protocolVersion: LEGACY, capabilities: {}, clientInfo: { name: 'mcp-check', version: '0' } }))
  check(init.res.status === 200 && init.json?.result?.protocolVersion, `2025 initialize answers (protocol ${init.json?.result?.protocolVersion})`)
  check((init.res.headers.get('content-type') ?? '').startsWith('application/json'), '2025 response is application/json, not an event stream')
  const notified = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { 'mcp-protocol-version': LEGACY })
  check(notified.res.status === 202, '2025 notifications/initialized answers 202')
  const list = await post(legacy('tools/list', {}), { 'mcp-protocol-version': LEGACY, 'mcp-session-id': 'made-up-a' })
  legacyTools = list.json?.result?.tools ?? []
  check(JSON.stringify(legacyTools.map((t) => t.name)) === JSON.stringify(TOOL_ORDER), 'tools/list is the seven tools in fixed order')
  check(legacyTools.every((t) => t.title && t.annotations?.readOnlyHint === true), 'every tool has a title and readOnlyHint')
  const list2 = await post(legacy('tools/list', {}), { 'mcp-protocol-version': LEGACY, 'mcp-session-id': 'made-up-b' })
  check(list2.res.status === 200, 'a different made-up session id is served the same (stateless)')
  for (const name of TOOL_ORDER) {
    const { res, json } = await post(legacy('tools/call', { name, arguments: SAMPLE[name] }), { 'mcp-protocol-version': LEGACY })
    check(res.status === 200 && json?.result && !json.result.isError, `2025 tools/call ${name} succeeds`)
    check((res.headers.get('content-type') ?? '').startsWith('application/json'), `${name} answered as JSON`)
    const env = envelopeOf(json.result)
    check(env.sources?.length > 0 && env.license?.id === 'CC-BY-4.0' && env.as_of, `${name} carries sources, license and as_of`)
    check(JSON.stringify(json.result.structuredContent?.data) === JSON.stringify(env.data), `${name} text block and structuredContent agree`)
    const text = JSON.stringify(env)
    check(text.length < 100_000, `${name} result is ${text.length} chars (under Claude Code's cap)`)
    console.log(`   as_of ${JSON.stringify(env.as_of)}`)
  }
  // What a client needs to cite the site and to say whose claim a field is.
  {
    const init = await post(legacy('initialize', { protocolVersion: LEGACY, capabilities: {}, clientInfo: { name: 'mcp-check', version: '0' } }))
    const text = init.json?.result?.instructions ?? ''
    check(/Recovered Factory/.test(text) && /Answer from these results first/.test(text) && /If you search, be careful/.test(text), 'instructions name the publisher and put our results first')
    const call = async (name, args) => envelopeOf((await post(legacy('tools/call', { name, arguments: args }), { 'mcp-protocol-version': LEGACY })).json.result)
    const agency = await call('get_agency', SAMPLE.get_agency)
    check(agency.data.page?.endsWith(`/en/agency/${SAMPLE.get_agency.slug}`) && agency.sources[0].url === agency.data.page, 'get_agency links the agency page and cites it first')
    check(agency.data.field_sources?.some((g) => g.fields.includes('agency_type') && /^ICE's roster/.test(g.source)), "get_agency field_sources marks agency_type as ICE's label")
    check(agency.entries?.every((e) => e.gloss) && agency.entries.some((e) => e.id.startsWith('model_') && /\/en\/model\//.test(e.page ?? '')), 'entries carry a gloss, and model entries a page')
    const rows = await call('search_agencies', SAMPLE.search_agencies)
    check(rows.data.every((r) => r.page?.endsWith(`/en/agency/${r.slug}`)), 'search rows carry the agency page')
    const state = await call('get_state_summary', SAMPLE.get_state_summary)
    check(state.data.page && state.sources[0].url === state.data.page, 'get_state_summary links the state page and cites it first')
    check(!state.as_of.news || state.ledger.datasets.news?.as_of === state.as_of.news, 'the ledger and as_of agree on the news brief date')
    const model = await call('get_entry', { id: 'model_wso' })
    check(Number.isInteger(model.data.active_agencies) && model.data.active_agencies > 0, `model_wso counts its active agencies (${model.data.active_agencies})`)
    for (const id of ['about', 'outside_sources']) check((await call('get_entry', { id })).data.text?.length > 100, `get_entry ${id} answers`)
    // A trip, walked in order (#493): every agreement type, from the start.
    const leg = (await call('get_interstate', { route: 'I-35', from: 'Wichita', to: 'Des Moines' })).data.leg
    check(leg?.stretches?.[0]?.start_mi === 0 && leg.agencies.length > 0 && leg.agencies.every((a, i, all) => i === 0 || all[i - 1].at_mi <= a.at_mi), `get_interstate leg I-35 Wichita → Des Moines walks ${leg?.agencies?.length} agencies in order`)
    // A city finds its county; an empty answer says which county was checked; a stale brief keeps its citations.
    const list = await post(legacy('tools/list', {}), { 'mcp-protocol-version': LEGACY })
    check(!list.json.result.tools.find((t) => t.name === 'get_entry').inputSchema.properties.id.enum, 'get_entry takes any id string, so a cached tool list cannot refuse a new entry')
    const naples = await call('search_agencies', { q: 'Naples, FL' })
    check(naples.data.some((r) => r.slug === SAMPLE.get_agency.slug && r.in_county_of === 'Naples city, FL'), 'a city name returns the agencies in its county, marked in_county_of')
    check(naples.sources.some((x) => x.publisher === 'U.S. Census Bureau'), 'a place lookup cites the Census lists')
    const reno = await call('search_agencies', { q: 'Reno', state: 'NV' })
    check(reno.total > 0 || (reno.notes.some((x) => /No active local or county agency on ICE's roster as of \d{4}-\d\d-\d\d has Reno in its name or is listed in Washoe County, NV/.test(x)) && reno.entries?.some((e) => e.id === 'outside_sources')), 'an empty place search is a dated no that names the county')
    check(/"Springfield" is a place in \d+ states/.test((await call('search_agencies', { q: 'Springfield' })).notes.join(' ')), 'a place name found in several states is not guessed at')
    const brief = state.data.news_brief
    check(!brief || (brief.tldr ? !brief.withheld : /^Built \d{4}-\d\d-\d\d/.test(brief.withheld ?? '')), 'a state brief is either returned or withheld with the reason')
    check(!brief?.cited || brief.cited.every((c) => c.title && /^https?:/.test(c.url)), `the brief's cited articles carry a title and link (${brief?.cited?.length ?? 0})`)
    check(/If the person writes in Spanish/.test(text), 'instructions cover Spanish speakers')
    // Everyday names, close spellings, counts, Spanish links.
    const boise = await call('search_agencies', { q: 'Boise' })
    check(boise.notes.some((x) => /Boise City city, ID \(Ada County\)/.test(x)) && !boise.data.some((r) => r.county === 'Boise County'), 'Boise is read as the city in Ada County, not Boise County')
    const typo = await call('search_agencies', { q: 'Albequerque' })
    check(typo.notes.some((x) => /Read as the closest one, Albuquerque city, NM/.test(x)), 'a misspelled place is read as the one close name, and the answer is told so')
    const count = await call('count_agencies', {})
    const everyone = await call('search_agencies', { limit: 1 })
    check(count.data.agencies === everyone.total && count.data.rows[0].count === everyone.total, `count_agencies and search_agencies agree on the active roster (${count.data.agencies})`)
    const series = await call('count_agencies', { group_by: ['period'], period: 'year', since: '2024-01-01' })
    check(series.data.rows.length >= 2 && series.data.rows.every((r) => r.on && Number.isInteger(r.count)) && series.data.rows.at(-1).count === everyone.total, 'a yearly series ends on today\'s count')
    const ranked = await call('count_agencies', { measure: 'added', group_by: ['state'], since: '2026-01-01' })
    check(ranked.data.rows.length > 1 && ranked.data.rows.every((r, i, a) => i === 0 || a[i - 1].count >= r.count), 'additions by state come ranked')
    const es = await call('get_agency', { ...SAMPLE.get_agency, lang: 'es' })
    const esWire = JSON.stringify({ d: es.data, s: es.sources, n: es.next, e: es.entries })
    check(es.data.page.includes('/es/agency/') && !/recoveredfactory\.net\/en\//.test(esWire) && es.next.every((x) => x.args.lang === 'es'), 'lang es points every page link at the Spanish pages and carries into next[]')
    // ICE's detainer and arrest records by state; the text of an agreement.
    const det = await call('count_ice_records', { record: 'detainers', group_by: ['state'] })
    const flSummary = await call('get_state_summary', { abbr: 'FL' })
    const flDet = det.data.rows.find((r) => r.state === 'FL')
    check(flDet && flDet.count === flSummary.data.ice_records.detainers.total && det.as_of.detainers === det.data.release.last_date, `count_ice_records and the Florida summary agree on detainers (${flDet?.count}), dated by the release`)
    check(det.data.rows.every((r, i, a) => i === 0 || a[i - 1].count >= r.count) && det.entries.some((e) => e.id === 'ice_records') && det.notes.some((x) => /No agency, jail or county is named/.test(x)), 'detainers by state come ranked, with what the counts cannot say')
    const months = await call('count_ice_records', { record: 'arrests', state: 'FL', group_by: ['period'] })
    const lastMonth = months.data.rows.at(-1).period
    check(months.data.rows.length > 12 && lastMonth < months.data.release.last_date.slice(0, 7) + '~' && months.data.rows.reduce((t, r) => t + r.count, 0) <= months.data.records, 'a monthly series of arrests holds only whole months and never exceeds the total')
    const badIce = await post(legacy('tools/call', { name: 'count_ice_records', arguments: { record: 'detainers', group_by: ['period', 'outcome'], period: 'month' } }), { 'mcp-protocol-version': LEGACY })
    check(badIce.json?.result?.isError === true && /recorded by year/.test(badIce.json.result.content[0].text), 'asking for outcomes by month is refused with the reason')
    const outline = await call('get_agreement_text', SAMPLE.get_agreement_text)
    const readable = outline.data.agreements.find((g) => g.text === 'read')
    check(readable && readable.sections.length >= 8 && readable.pdf_url.endsWith('.pdf') && outline.sources.some((x) => x.url === readable.pdf_url), `an agreement's outline lists its sections and links the PDF (${readable?.sections.length} sections)`)
    const passage = await call('get_agreement_text', { ...SAMPLE.get_agreement_text, search: 'detainer' })
    check(passage.total >= 1 && passage.data.passages.every((x) => /detainer/i.test(x.text) && x.page >= 1 && passage.data.headings[x.section]), `searching an agreement returns the paragraphs with the word, each with its page (${passage.total})`)
    const whole = await call('get_agreement_text', { ...SAMPLE.get_agreement_text, section: 'all', limit: 120 })
    const wholeText = JSON.stringify(whole.data)
    check(!/not reproduced|withheld/.test(wholeText) && whole.data.passages.every((x) => x.page >= 1) && whole.total > 40, `an agreement read whole is the text as extracted, nothing masked (${whole.total} paragraphs)`)

    // Press coverage in both languages.
    const news = await call('list_news', { state: 'FL' })
    check(news.total > 10 && news.data.by_language.es > 0 && news.data.articles.every((a, i, all) => a.url && a.title && (i === 0 || (all[i - 1].date ?? '') >= (a.date ?? ''))), `a state's press coverage comes newest first, with Spanish-language articles in it (${news.total} for Florida, ${news.data.by_language.es} in Spanish)`)
    const newsEs = await call('list_news', { state: 'FL', language: 'es', limit: 5 })
    check(newsEs.data.articles.length > 0 && newsEs.data.articles.every((a) => a.language === 'es') && (newsEs.as_of.news_pool ?? newsEs.as_of.news) === newsEs.data.gathered, 'language es returns only Spanish articles, dated by the day they were gathered')
    const only = await call('list_news', { state: 'FL', only_287g: true, limit: 5 })
    const collabOnly = await call('list_news', { state: 'FL', only_collaboration: true, limit: 5 })
    check(!news.as_of.news_pool || (news.data.about_collaboration >= news.data.about_287g && collabOnly.data.articles.every((a) => a.about_collaboration === true) && collabOnly.total === news.data.about_collaboration), `the collaboration filter keeps the articles about police working with ICE and the fights over it, which include the 287(g) ones (${news.as_of.news_pool ? `${news.data.about_collaboration} of ${news.total}, ${news.data.about_287g} about 287(g)` : 'no pool in this build'})`)
    check(!news.as_of.news_pool || (news.data.matching.all >= news.total && news.data.about_287g > 0 && only.data.articles.every((a) => a.about_287g === true) && only.total === news.data.about_287g), `with a pool pulled on the last refresh, the answer says how much coverage there is and which articles are about 287(g) (${news.as_of.news_pool ? `${news.data.about_287g} of ${news.total}, gathered ${news.data.gathered}` : 'no pool in this build'})`)

    const gone = await call('list_roster_changes', { since: '2026-01-01', kind: 'removed', limit: 3 })
    check(gone.notes.some((x) => /summary counts every kind of change/.test(x)), 'a filtered change list says what its summary covers')
    check(!state.data.state_law || /^(State law|No statewide)/.test(state.data.state_law.stance), `the state summary carries the state-law reading when the build has one (${state.data.state_law?.stance ?? 'none'})`)
  }
  const bad = await post(legacy('tools/call', { name: 'get_agency', arguments: { slug: 'collier-county-sherif-office-fl' } }), { 'mcp-protocol-version': LEGACY })
  check(bad.json?.result?.isError === true && /Closest slugs by spelling/.test(bad.json.result.content[0].text), 'a bad slug is an execution error with suggestions')
  const missing = await post(legacy('tools/call', { name: 'list_roster_changes', arguments: {} }), { 'mcp-protocol-version': LEGACY })
  check(missing.res.status === 200 && (missing.json?.result?.isError || missing.json?.error), 'a missing required argument is not a 500')
  const clamped = await post(legacy('tools/call', { name: 'search_agencies', arguments: { limit: 999 } }), { 'mcp-protocol-version': LEGACY })
  check(envelopeOf(clamped.json.result).notes.some((s) => /maximum/.test(s)), 'limit above the maximum is clamped with a note')
  const batch = await post([legacy('tools/list', {}), legacy('tools/list', {})], { 'mcp-protocol-version': LEGACY })
  check(batch.res.status >= 400 || batch.json?.error, `a JSON-RPC batch is refused (status ${batch.res.status})`)
  const big = await post(JSON.stringify(legacy('tools/list', { pad: 'x'.repeat(70_000) })), { 'mcp-protocol-version': LEGACY })
  check(big.res.status === 413, 'a body over 64 KB is refused with 413')
}

// 2026-07-28 dialect
{
  const disc = await post(modern('server/discover'), modernHeaders('server/discover'))
  check(disc.res.status === 200 && disc.json?.result, '2026 server/discover answers')
  const list = await post(modern('tools/list'), modernHeaders('tools/list'))
  check(list.res.status === 200 && list.json?.result?.tools?.length === TOOL_ORDER.length, '2026 tools/list without Mcp-Name answers')
  check(Number(list.json.result.ttlMs) > 0 && list.json.result.cacheScope === 'public', 'tools/list carries a public cache hint')
  const call = await post(modern('tools/call', { name: 'search_agencies', arguments: SAMPLE.search_agencies }), modernHeaders('tools/call', 'search_agencies'))
  check(call.res.status === 200 && !call.json?.result?.isError, '2026 tools/call succeeds')
  check((call.res.headers.get('content-type') ?? '').startsWith('application/json'), '2026 response is application/json')
  const noMethod = await post(modern('tools/call', { name: 'search_agencies', arguments: {} }), { 'mcp-protocol-version': MODERN, 'mcp-name': 'search_agencies' })
  check(noMethod.res.status === 400 && noMethod.json?.error?.code === -32020, 'tools/call without Mcp-Method is rejected (-32020): the CloudFront whitelist test')
  const noName = await post(modern('tools/call', { name: 'search_agencies', arguments: {} }), { 'mcp-protocol-version': MODERN, 'mcp-method': 'tools/call' })
  check(noName.res.status === 400 && noName.json?.error?.code === -32020, 'tools/call without Mcp-Name is rejected (-32020)')
  const mismatch = await post(modern('tools/call', { name: 'search_agencies', arguments: {} }), modernHeaders('tools/list', 'search_agencies'))
  check(mismatch.res.status === 400, 'Mcp-Method that disagrees with the body is rejected')
  const t0 = Date.now()
  const listen = await post(modern('subscriptions/listen', { notifications: { toolsListChanged: true } }), modernHeaders('subscriptions/listen'))
  check(Date.now() - t0 < 5000, `subscriptions/listen returns promptly (${Date.now() - t0} ms, status ${listen.res.status})`)
}

// No throttling of a real user.
{
  let okCount = 0
  for (let i = 0; i < 100; i++) {
    const { res } = await post(legacy('tools/call', { name: 'search_agencies', arguments: { state: 'TX', limit: 1 } }), { 'mcp-protocol-version': LEGACY })
    if (res.status === 200) okCount++
  }
  check(okCount === 100, '100 sequential calls from one machine all succeed')
}
console.log(`\nall ${n} checks passed against ${url}`)
