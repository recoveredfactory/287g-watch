// The one place the site's license and its upstream sources are defined. The CSV
// download, the elections files, the news briefs and provenance.json all read
// from here, so the attribution line cannot drift between them.

export const SITE_LICENSE = {
  id: 'CC-BY-4.0',
  name: 'Creative Commons Attribution 4.0 International',
  short: 'CC BY 4.0',
  url: 'https://creativecommons.org/licenses/by/4.0/',
  credit: 'Recovered Factory / 287(g) Watch',
  attribution: 'Recovered Factory / 287(g) Watch (287g.recoveredfactory.net)',
  attribution_url: 'https://287g.recoveredfactory.net',
  contact: 'davideads@recoveredfactory.net',
} as const

export type License = { id: string; name: string; url: string }

export type SourceRef = {
  title: string
  publisher: string
  url: string
  license: License | null
  cite: string
}

const CC0: License = { id: 'CC0-1.0', name: 'CC0 1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' }
const CC_BY: License = { id: SITE_LICENSE.id, name: SITE_LICENSE.name, url: SITE_LICENSE.url }
const PUBLIC_RECORD: License = { id: 'public-record', name: 'U.S. government record, no copyright', url: 'https://www.usa.gov/government-copyright' }

export const SOURCES = {
  ice_roster: {
    title: 'ICE 287(g) participating agencies roster, archived snapshots',
    publisher: 'appelson/Tracking_287g (from ice.gov/identify-and-arrest/287g)',
    url: 'https://github.com/appelson/Tracking_287g/tree/main/sheets',
    license: PUBLIC_RECORD,
    cite: 'ICE 287(g) roster, via appelson/Tracking_287g snapshot <snapshot>',
  },
  moa_pdfs: {
    title: 'Signed 287(g) memoranda of agreement (PDF)',
    publisher: 'appelson/Tracking_287g (from ICE FOIA reading room and ice.gov)',
    url: 'https://github.com/appelson/Tracking_287g/tree/main/agreements',
    license: PUBLIC_RECORD,
    cite: 'ICE 287(g) memorandum of agreement, <agency>, <pdf_url>',
  },
  fbi_lee: {
    title: 'FBI Crime Data Explorer: Law Enforcement Employees (LEE)',
    publisher: 'FBI Criminal Justice Information Services',
    url: 'https://cde.ucr.cjis.gov/LATEST/webapp/#/pages/downloads',
    license: PUBLIC_RECORD,
    cite: 'FBI Law Enforcement Employees data, <data_year>',
  },
  census_zcta: {
    title: 'ZCTA relationship files, 2020: ZIP code areas to counties and places',
    publisher: 'U.S. Census Bureau',
    url: 'https://www.census.gov/geographies/reference-files/time-series/geo/relationship-files.2020.html',
    license: PUBLIC_RECORD,
    cite: 'U.S. Census Bureau 2020 ZCTA relationship files',
  },
  census_gazetteer: {
    title: 'U.S. Gazetteer Files, 2023',
    publisher: 'U.S. Census Bureau',
    url: 'https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html',
    license: PUBLIC_RECORD,
    cite: 'U.S. Census Bureau Gazetteer Files 2023 (county and place centroids)',
  },
  census_roads: {
    title: 'TIGER/Line primary roads and cartographic boundary files, 2024',
    publisher: 'U.S. Census Bureau',
    url: 'https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html',
    license: PUBLIC_RECORD,
    cite: 'U.S. Census Bureau TIGER/Line primary roads and cartographic boundaries, <roads_year>',
  },
  agreements_csv: {
    title: 'agreements.csv: roster joined to ICPSR study 38771 (ORIs, population, budgets)',
    publisher: 'appelson/Tracking_287g, commit 0afaab4f (last publication, 2026-06-08)',
    url: 'https://github.com/appelson/Tracking_287g/blob/0afaab4f/data/agreements.csv',
    license: null,
    cite: 'appelson/Tracking_287g agreements.csv (commit 0afaab4f), joined to ICPSR 38771',
  },
  elections_bolts: {
    title: 'Which Counties Elect Their Prosecutors and Sheriffs in 2026?',
    publisher: 'Bolts (Daniel Nichanian)',
    url: 'https://boltsmag.org/whats-on-the-ballot/prosecutor-and-sheriff-elections-in-2026/',
    license: null,
    cite: 'Bolts, Daniel Nichanian, "Which Counties Elect Their Prosecutors and Sheriffs in 2026?", updated <updated>',
  },
  elections_candidates: {
    title: 'Sheriff candidates and results, 2026, from county and state election offices',
    publisher: '287(g) Watch (hand-compiled; each row cites its office source)',
    url: 'https://287g.recoveredfactory.net/en/about#elections',
    license: CC_BY,
    cite: '<source_title>, retrieved <retrieved> (<source_url>)',
  },
  mit_election_lab: {
    title: 'County Presidential Election Returns 2000-2024',
    publisher: 'MIT Election Data and Science Lab',
    url: 'https://doi.org/10.7910/DVN/VOQCHQ',
    license: CC0,
    cite: 'MIT Election Data and Science Lab, County Presidential Election Returns 2000-2024, doi:10.7910/DVN/VOQCHQ, version <version>',
  },
  muckrock: {
    title: 'ICE Detainers and 287(g) Policies (FOIA multirequest)',
    publisher: 'MuckRock',
    url: 'https://www.muckrock.com/',
    license: null,
    cite: 'MuckRock FOIA request <foia_id>, <absolute_url>',
  },
  news_briefs: {
    title: 'State news briefs (AI-drafted summaries of cited press coverage)',
    publisher: '287(g) Watch',
    url: 'https://287g.recoveredfactory.net/en/about#ai',
    license: CC_BY,
    cite: '287(g) Watch state news brief for <state>, built <built_at>; cited articles belong to their publishers',
  },
  // Current sheriffs by county, read from each state association's directory (#446).
  sheriff_associations: {
    title: 'State sheriffs\' association directories (each record names its page)',
    publisher: 'State sheriffs\' associations',
    url: 'https://www.sheriffs.org/state-sheriffs-associations/',
    license: null,
    cite: '<state> Sheriffs\' Association directory, read <retrieved>',
  },
  // Kentucky's and Arkansas's sheriffs, from the state associations of counties' directories of officials (#446).
  county_associations: {
    title: 'State associations of counties, directories of county officials (each record names its page)',
    publisher: 'Kentucky Association of Counties; Association of Arkansas Counties',
    url: 'https://www.kaco.org/county-information/county-officials-directory/',
    license: null,
    cite: '<state> association of counties directory, read <retrieved>',
  },
  // Mississippi's sheriffs; its association publishes no list (#446).
  ms_county_directory: {
    title: 'County Offices and Directory (Mississippi Secretary of State, yearly)',
    publisher: 'Mississippi Secretary of State',
    url: 'https://www.sos.ms.gov/sites/default/files/publications/County%20Offices%20and%20Directory_2026.pdf',
    license: null,
    cite: 'Mississippi Secretary of State, County Offices and Directory, read <retrieved>',
  },
  // Missouri's sheriffs, whose association's directory is for members only (#446).
  mo_law_enforcement_agencies: {
    title: 'Missouri Law Enforcement Agencies (data.mo.gov)',
    publisher: 'Missouri Department of Public Safety, Peace Officer Standards and Training',
    url: 'https://data.mo.gov/Public-Safety/Missouri-Law-Enforcement-Agencies/cgbu-k38b',
    license: { id: 'public-domain', name: 'Public domain, as data.mo.gov marks it', url: 'https://data.mo.gov/Public-Safety/Missouri-Law-Enforcement-Agencies/cgbu-k38b' },
    cite: 'Missouri Department of Public Safety, Missouri Law Enforcement Agencies, read <retrieved>',
  },
  news_pool: {
    title: 'Press articles gathered for each state from the news corpus (relevance-screened by machine)',
    publisher: '287(g) Watch',
    url: 'https://287g.recoveredfactory.net/en/about#ai',
    license: CC_BY,
    cite: '287(g) Watch press pool for <state>, gathered <gathered>; each article belongs to its publisher',
  },
  ddp: {
    title: 'ICE detainer and arrest records, released under FOIA litigation',
    publisher: 'Deportation Data Project (UC Berkeley Law and UCLA)',
    url: 'https://deportationdata.org',
    license: CC0,
    cite: 'Deportation Data Project, ICE <table> records through <last_date>, counted by 287(g) Watch',
  },
} satisfies Record<string, SourceRef>

export type SourceId = keyof typeof SOURCES
