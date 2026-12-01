// Sources dropped from the press pools (#415), by kind and never by viewpoint:
// a law firm's own marketing, an aggregator reposting others' work, and
// local-branded "Herald" sites seen publishing about places they are not in.
// Real outlets with similar names (Miami Herald, Law360) are not touched.

// A law firm's site: "montyramirezlaw.com", "vasquezlawnc.com", "abogadoquiroga.com".
const LAW_FIRM = /(abogad|attorney|lawyer|lawfirm|lawoffice|lawgroup)|law(nc|ms|plc)?$/
const LEGAL_NEWS = new Set(['law', 'law360', 'bloomberglaw'])

const AGGREGATORS = new Set(['khanlist.com', 'ground.news', 'newsbreak.com'])

// Each seen with a story about another state or county: the Oklahoma County Herald on
// Orange County, Calif., the Cuyahoga Herald on Doral, Fla.
const OUT_OF_AREA = new Set([
  'cuyahogaherald.com',
  'oklahomacountyherald.com',
  'lacountyherald.com',
  'uintacountyherald.com',
  'jacksonmsherald.com',
  'oaklandcountyherald.com',
  'bexarcountyherald.com',
  'centralfloridaherald.com',
  'latinoherald.com',
  'breakingherald.com',
])

const host = (s: string | null): string | null => {
  if (!s) return null
  try {
    return new URL(s.includes('://') ? s : `https://${s}`).hostname.replace(/^www\./, '').toLowerCase()
  } catch {
    return null
  }
}

// The site's name without its suffix: "news.bloomberglaw.com" → "bloomberglaw".
const label = (h: string) => h.split('.').slice(-2, -1)[0] ?? h

export function blockedSource(url: string, publication: string | null): string | null {
  for (const h of [host(url), host(publication)]) {
    if (!h || h === 'news.google.com') continue
    if (AGGREGATORS.has(h)) return 'aggregator'
    if (OUT_OF_AREA.has(h)) return 'out-of-area site'
    // An attorney general's office is a government source, not a firm.
    if (!h.endsWith('.gov') && !LEGAL_NEWS.has(label(h)) && LAW_FIRM.test(label(h))) return 'law firm'
  }
  return null
}
