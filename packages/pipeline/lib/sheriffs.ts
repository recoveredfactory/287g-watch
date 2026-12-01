// Current sheriffs by county, read from state sheriffs' associations' directories, or from
// the state where it publishes the list (#446). Each state's directory has its own markup, so each gets a small reader that
// returns county and name; the build matches counties to FIPS codes.

// note: what the directory says beside the name, such as "interim" or "appointed August 27, 2025".
// retrieved: the date a name was read, when not the day of the build (a list copied by hand).
export type SheriffRow = { county: string; name: string; note?: string; retrieved?: string }
export type Sheriff = { state: string; county: string; county_fips: string; name: string; note?: string; source_url: string; retrieved: string }

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITIES[e.toLowerCase()] ?? m),
  )
const text = (html: string) => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
const tidy = (name: string) => name.replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim()
// "Harvey Scites (Appointed August 27, 2025)" → the name, and the parenthesis as a note.
function row(county: string, raw: string, note?: string): SheriffRow {
  const m = tidy(raw).match(/^(.*?)\s*\(([^)]+)\)$/)
  const extra = [note, m?.[2].toLowerCase()].filter(Boolean).join('; ')
  return { county, name: m ? m[1] : tidy(raw), ...(extra ? { note: extra } : {}) }
}

// publisher: who keeps the list, named in answers as the source of each name.
// pages: where to read it when that is not url, the page cited; several are read in turn and joined.
// pdf: the pages are PDFs, handed to read() as pdftotext -layout text.
// delayMs: the wait between this site's pages, when not the build's usual ten seconds.
// file: a list kept in the repo, read instead of fetching url, for a site only a browser can open.
export type Reader = { title: string; publisher: string; url: string; pages?: string[]; pdf?: boolean; delayMs?: number; file?: string; read: (html: string) => SheriffRow[] }

export const READERS: Record<string, Reader> = {
  // The county map labels each county: aria-label="Aiken County, Sheriff Marty Sawyer".
  SC: {
    title: 'South Carolina Sheriffs\' Association, Find a Sheriff',
    publisher: 'South Carolina Sheriffs\' Association',
    url: 'https://sheriffsc.org/find-a-sheriff/',
    read: (html) => [...html.matchAll(/aria-label="([^"]+?) County, (Interim |Acting )?Sheriff ([^"]+)"/g)].map((m) => row(decode(m[1]), decode(m[3]), m[2]?.trim().toLowerCase())),
  },
  // One line per county: "Barbour County Sheriff Brett Carpenter".
  WV: {
    title: 'West Virginia Sheriffs\' Association, WV Sheriffs',
    publisher: 'West Virginia Sheriffs\' Association',
    url: 'https://www.wvsheriff.org/?page_id=21',
    read: (html) =>
      html
        .split(/<\/(?:p|h[1-6]|li|div|td)>|<br\s*\/?>/i)
        .map(text)
        .flatMap((l) => {
          const m = l.match(/^([A-Z][A-Za-z .'-]+?) County Sheriff (.+)$/)
          return m ? [row(m[1], m[2])] : []
        }),
  },
  // Headings in a run: the sheriff's name, the county, then an address ending "TN 37716".
  // Anchored on the address, since one county heading drops the word County ("Fentress").
  TN: {
    title: 'Tennessee Sheriffs\' Association, Sheriff Directory',
    publisher: 'Tennessee Sheriffs\' Association',
    url: 'https://tnsheriffs.com/sheriff-directory/',
    read: (html) => {
      const heads = [...html.matchAll(/<(h[1-6])[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => text(m[2]).replace(/\u200b/g, '').trim())
      return heads.flatMap((h, i) => (/\bTN \d{5}\b/.test(h) && i >= 2 ? [row(heads[i - 1].replace(/ County$/, ''), heads[i - 2])] : []))
    },
  },
  // One card per sheriff: a heading "Sheriff Grady Judd", then the county alone, "Polk".
  FL: {
    title: 'Florida Sheriffs Association, Meet the Sheriffs',
    publisher: 'Florida Sheriffs Association',
    url: 'https://flsheriffs.org/staff-type/sheriff/',
    read: (html) =>
      [...html.matchAll(/card:post::heading">([\s\S]*?)<\/h2>\s*<div class="card:post::role">([\s\S]*?)<\/div>/g)].flatMap((m) => {
        const s = text(m[1]).match(/^(Interim |Acting )?Sheriff (.+)$/)
        return s ? [row(text(m[2]), s[2], s[1]?.trim().toLowerCase())] : []
      }),
  },
  // A table: county in capitals, then "Sheriff Mark Melton". A county with no sheriff listed is left out.
  GA: {
    title: 'Georgia Sheriffs\' Association, Sheriffs by County',
    publisher: 'Georgia Sheriffs\' Association',
    url: 'https://georgiasheriffs.org/resources/sheriffs-by-county/',
    read: (html) =>
      [...html.matchAll(/<tr>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/g)].flatMap((m) => {
        const s = text(m[2]).match(/^(Interim |Acting )?Sheriff (.+)$/)
        // The table spells McDuffie "MCDUFFLE".
        const county = text(m[1]).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).replace(/^Mcduffle$/, 'McDuffie')
        return s ? [row(county, s[2], s[1]?.trim().toLowerCase())] : []
      }),
  },
  // Six alphabetical pages, each county a paragraph: "<strong>Anderson County</strong><br />Sheriff Rudy Flores<br />".
  TX: {
    title: 'Sheriffs\' Association of Texas, Sheriff Directory',
    publisher: 'Sheriffs\' Association of Texas',
    url: 'https://txsheriffs.org/directory/',
    pages: ['a-c/', 'd-g', 'h-k', 'l-o', 'p-t', 'u-z'].map((p) => `https://txsheriffs.org/directory-${p}`),
    read: (html) =>
      [...html.matchAll(/<strong>([^<]+?) County<\/strong>\s*<br\s*\/?>([^<]*)/g)].flatMap((m) => {
        const s = text(m[2]).match(/^(Interim |Acting )?Sheriff (.+)$/)
        return s ? [row(text(m[1]), s[2], s[1]?.trim().toLowerCase())] : []
      }),
  },
  // The association's directory is for members only; the state's list of law enforcement
  // agencies names each sheriff's office's head. St. Louis city has its own sheriff.
  MO: {
    title: 'Missouri Department of Public Safety, Missouri Law Enforcement Agencies (data.mo.gov)',
    publisher: 'Missouri Department of Public Safety',
    url: 'https://data.mo.gov/Public-Safety/Missouri-Law-Enforcement-Agencies/cgbu-k38b',
    pages: ['https://data.mo.gov/resource/cgbu-k38b.json?$limit=5000'],
    read: (json) =>
      (JSON.parse(json) as { county_name?: string; ceo_name?: string; ceo_title?: string; agency_type?: string }[])
        .filter((a) => a.agency_type === 'County' && a.ceo_title === 'Sheriff' && a.county_name && a.ceo_name?.trim())
        .map((a) => row(a.county_name!, a.ceo_name!)),
  },
  // The page loads its list from this JSON feed: first and last names by county.
  OK: {
    title: 'Oklahoma Sheriffs\' Association, Current Oklahoma Sheriffs',
    publisher: 'Oklahoma Sheriffs\' Association',
    url: 'https://www.oklahomasheriffs.org/current-oklahoma-sheriffs',
    pages: ['https://www.oklahomasheriffs.org/dmxConnect/api/sheriffs/Read.php?limit=100'],
    read: (json) =>
      (JSON.parse(json) as { query: { data: { county?: string; fName?: string; lName?: string }[] } }).query.data
        .filter((s) => s.county && s.lName?.trim())
        .map((s) => row(s.county!, `${s.fName ?? ''} ${s.lName}`)),
  },
  // One card per parish: "ACADIA PARISH", then "Sheriff K. P. Gibson" (one card drops the word Sheriff).
  LA: {
    title: 'Louisiana Sheriffs\' Association, Sheriffs Directory',
    publisher: 'Louisiana Sheriffs\' Association',
    url: 'https://lsa.org/sheriffs-directory/',
    read: (html) =>
      html.split('<article class="directorist-listing-single').slice(1).flatMap((card) => {
        const parish = card.match(/directorist-listing-title"><a[^>]*>([\s\S]*?)<\/a>/)
        const first = card.match(/<li[^>]*>([\s\S]*?)<\/li>/)
        const name = first ? text(first[1]).replace(/^Sheriff /, '') : ''
        return parish && /[a-z]/.test(name) ? [row(text(parish[1]), name)] : []
      }),
  },
  // The association publishes no list. The Secretary of State's yearly directory of county
  // offices gives each county a heading ("ADAMS COUNTY") and a dotted line per office:
  // "Sheriff. ....... Travis Lamont Patten. ....... 306 State St.". A county with two
  // judicial districts lists its sheriff under each; the first is kept. A long county
  // repeats its heading on the next page ("HARRISON COUNTY (CONTINUED)").
  MS: {
    title: 'Mississippi Secretary of State, County Offices and Directory 2026',
    publisher: 'Mississippi Secretary of State',
    url: 'https://www.sos.ms.gov/sites/default/files/publications/County%20Offices%20and%20Directory_2026.pdf',
    pdf: true,
    read: (layout) => {
      const rows: SheriffRow[] = []
      let county = ''
      let underSheriff = false
      for (const line of layout.split('\n')) {
        const heading = line.match(/^\s*([A-Z][A-Z .'-]+?) COUNTY\s*$/)
        if (heading) [county, underSheriff] = [heading[1], false]
        if (!county || rows.some((r) => r.county === county)) continue
        const own = line.match(/^\s*Sheriff[\s.]*?\.{2,}\s*([A-Z].+?)\.?\s*\.{3,}/)
        const district = underSheriff && line.match(/^\s+\S.*?Judicial[\s.]*?\.{2,}\s*([A-Z].+?)\.?\s*\.{3,}/)
        if (own || district) rows.push(row(county, (own || district)![1].replace(/,? (Sr|Jr)$/, ', $1.')))
        underSheriff = /^\s*Sheriff\s*$/.test(line) || (underSheriff && /^\s/.test(line))
      }
      return rows
    },
  },
  // The page carries its list as a script variable: var sheriffs = [{"county":"Alamance","name":"Sheriff Terry S. Johnson",…}].
  NC: {
    title: 'North Carolina Sheriffs\' Association, Sheriffs',
    publisher: 'North Carolina Sheriffs\' Association',
    url: 'https://ncsheriffs.org/',
    read: (html) =>
      (JSON.parse(html.match(/var sheriffs = (\[.*\]);?\s*$/m)?.[1] ?? '[]') as { county?: string; name?: string }[])
        .map((s) => ({ county: s.county ?? '', name: tidy(decode(s.name ?? '')).replace(/^Sheriff /, '') }))
        .filter((s) => s.county && s.name && s.name !== 'Vacant')
        .map((s) => row(s.county, s.name)),
  },
  // A Next.js page whose data is an escaped JSON string: \"title\":\"Autauga County\",\"jobtitle\":\"Mark Harrell (R) \".
  // The party in parentheses is dropped, not kept as a note.
  AL: {
    title: 'Alabama Sheriffs Association, Sheriffs Directory',
    publisher: 'Alabama Sheriffs Association',
    url: 'https://www.alabamasheriffs.com/sheriffSDirectory',
    read: (html) =>
      [...html.matchAll(/\\"title\\":\\"([^"\\]+?) County\s*\\",\\"jobtitle\\":\\"([^"\\]+)\\"/g)].map((m) => row(m[1], m[2].replace(/\s*\([A-Z]\)\s*$/, ''))),
  },
  // The Kentucky Association of Counties' directory of county officials, filtered to sheriffs:
  // each entry has a hidden "Adair County" label, the name in an <h3>, then the office.
  KY: {
    title: 'Kentucky Association of Counties, County Officials Directory (County Sheriff)',
    publisher: 'Kentucky Association of Counties',
    url: 'https://www.kaco.org/county-information/county-officials-directory/?coId=All&title=County+Sheriff',
    read: (html) =>
      html.split('official-county-name').slice(1).flatMap((entry) => {
        const county = entry.match(/title-county-name-all[^>]*>([^<]+?) County\s*<\/span>/)
        const name = entry.match(/official-name">\s*<h3>([\s\S]*?)<\/h3>/)
        const office = entry.match(/official-title">\s*([^<]*?)\s*<\/div>/)
        return county && name && office?.[1] === 'County Sheriff' ? [row(county[1], text(name[1]))] : []
      }),
  },
  // The association's site turns scripts away. The Association of Arkansas Counties gives
  // each county a page of its officials: "<strong>County Sheriff</strong><br />Eric Higgins<br />".
  // Where the sheriff also collects taxes the heading reads "Sheriff/Collector" or similar.
  AR: {
    title: 'Association of Arkansas Counties, county pages',
    publisher: 'Association of Arkansas Counties',
    url: 'https://arcounties.org/counties/',
    pages: (
      'arkansas ashley baxter benton boone bradley calhoun carroll chicot clark clay cleburne cleveland columbia conway craighead crawford crittenden cross dallas desha drew faulkner franklin fulton garland grant greene hempstead hot-spring howard independence izard jackson jefferson johnson lafayette lawrence lee lincoln little-river logan lonoke madison marion miller mississippi monroe montgomery nevada newton ouachita perry phillips pike poinsett polk pope prairie pulaski randolph saline scott searcy sebastian sevier sharp st-francis stone union van-buren washington white woodruff yell'
    )
      .split(' ')
      .map((c) => `https://arcounties.org/counties/${c}/`),
    // 75 small pages; three seconds apart keeps a weekly read to about four minutes.
    delayMs: 3_000,
    read: (html) =>
      html.split(/<\/html>/i).flatMap((page) => {
        const county = page.match(/<title>\s*([^|<]+?)\s*\|/)
        const sheriff = page.match(/<strong>[^<]*Sheriff[^<]*<\/strong>(?:\s*\/?\s*<strong>[^<]*<\/strong>)*\s*<br\s*\/?>\s*([^<]+?)\s*<br/)
        return county && sheriff && /[a-z]/.test(sheriff[1]) ? [row(text(county[1]), text(sheriff[1]))] : []
      }),
  },
  // The association's site closes the connection on anything but a browser, so its
  // county map is copied by hand into a tab-separated file: county, name, date copied.
  KS: {
    title: 'Kansas Sheriffs\' Association, County Map & Sheriff Directory (copied by hand)',
    publisher: 'Kansas Sheriffs\' Association',
    url: 'https://www.kansassheriffs.org/',
    file: 'data/sheriffs_ks.tsv',
    read: (tsv) =>
      tsv
        .split(/\r?\n/)
        .slice(1)
        .map((line) => line.split('\t').map((f) => f.trim()))
        .filter(([county, name, copied]) => county && name && /^\d{4}-\d{2}-\d{2}$/.test(copied ?? ''))
        .map(([county, name, copied]) => ({ ...row(county.replace(/ County$/, ''), name), retrieved: copied })),
  },
}

// A state's new read replaces its old one unless it came back short: a redesigned
// page that yields a fraction of the counties must not quietly drop the rest.
export const MIN_KEPT = 0.8

export function mergeState(fresh: Sheriff[], previous: Sheriff[]): { sheriffs: Sheriff[]; kept: boolean } {
  if (previous.length && fresh.length < previous.length * MIN_KEPT) return { sheriffs: previous, kept: true }
  return { sheriffs: fresh, kept: false }
}
