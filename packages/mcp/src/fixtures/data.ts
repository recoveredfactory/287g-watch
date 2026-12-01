// A tiny roster with the shapes the tools care about: two rows for one real
// agency (duplicate history), a terminated agency, a pending one, an accented
// county, and a provenance manifest.
import { decode, type RawDoc } from "shared/interstates";
import type { AgencyRecord, AgreementText, IceRecords, McpData, NewsBrief, Provenance } from "../types.ts";

const base = (over: Partial<AgencyRecord>): AgencyRecord => ({
  slug: "x",
  name: "X",
  state: "FL",
  agency_type: "County",
  models: ["Task Force Model"],
  primary_model: "Task Force Model",
  signed_date: "2025-03-01",
  first_seen_date: "2025-03-04",
  terminated_date: null,
  snapshot_date: "2026-11-10",
  history: [{ date: "2025-03-04", added: ["Task Force Model"], removed: [] }],
  status: "active",
  ...over,
});

export const ACTIVE: AgencyRecord[] = [
  base({
    slug: "collier-county-sheriffs-office-fl",
    name: "Collier County Sheriff's Office",
    county: "Collier County",
    county_fips: "12021",
    models: ["Jail Enforcement Model", "Task Force Model"],
    primary_model: "Jail Enforcement Model",
    signed_date: "2020-06-09",
    first_seen_date: "2021-01-13",
    history: [
      { date: "2021-01-13", added: ["Jail Enforcement Model"], removed: [] },
      { date: "2025-03-04", added: ["Task Force Model"], removed: [] },
    ],
    moa_url: "https://github.com/appelson/Tracking_287g/tree/main/agreements/x/FLORIDA/Collier",
    contact_phone: "(239) 252-0555",
    contact_address: "3319 E. Tamiami Tr. East Naples, FL",
    lea_signer_name: "Kevin Rambosk",
    moa_poc_name: "Jane Doe",
    moa_poc_email: "jane@example.gov",
    moa_poc_phone: "555-0100",
    lee: { pub_agency_name: "Collier", agency_type_name: "County", population: 382493, officer_ct: 561, civilian_ct: 381, total_pe_ct: 942, pe_ct_per_1000: 2.46, data_year: 2025 },
    agreements: [{ model: "Jail Enforcement Model", pdf_url: "https://github.com/appelson/Tracking_287g/blob/main/agreements/x/collier-jem.pdf", date_signed: "June 9, 2020", date_filename: "2020-06-09", ice_signer_name: null, ice_signer_title: null, ice_field_office: "Miami", lea_signer_name: "Kevin Rambosk", moa_poc_name: "Jane Doe", moa_poc_email: "jane@example.gov", moa_poc_phone: "555-0100", moa_poc_address: "1 Main St", addendum_date: null, addendum_signer: null }],
  }),
  // The same real agency twice, as upstream's per-model rows produce.
  base({ slug: "doral-police-department-fl", name: "Doral Police Department", county: "Miami-Dade County", county_fips: "12086", agency_type: "Municipality", first_seen_date: "2025-03-04", history: [{ date: "2025-03-04", added: ["Task Force Model"], removed: [] }, { date: "2025-10-01", added: ["Warrant Service Officer"], removed: [] }], models: ["Task Force Model", "Warrant Service Officer"] }),
  base({ slug: "doral-police-department-fl-1", name: "Doral Police Department", county: "Miami-Dade County", county_fips: "12086", agency_type: "Muncipality", first_seen_date: "2025-03-04", history: [{ date: "2025-03-04", added: ["Task Force Model"], removed: [] }, { date: "2025-10-01", added: ["Warrant Service Officer"], removed: [] }], models: ["Task Force Model", "Warrant Service Officer"] }),
  base({ slug: "dona-ana-county-sheriffs-office-nm", name: "Doña Ana County Sheriff's Office", state: "NM", county: "Doña Ana County", county_fips: "35013", first_seen_date: "2025-11-01", history: [{ date: "2025-11-01", added: ["Task Force Model"], removed: [] }] }),
];

// A state agency ICE files under a county that no longer exists, with an agreement whose signers were only partly
// extracted. Kept out of ACTIVE so the counts the other tests rely on stay put; withStateAgency() adds it.
export const STATE_AGENCY = base({
  slug: "florida-department-of-corrections-fl",
  name: "Florida Department of Corrections",
  county: "Mosquito County",
  county_fips: null,
  agency_type: "State Agency",
  models: ["Warrant Service Officer"],
  primary_model: "Warrant Service Officer",
  signed_date: "2026-07-28",
  first_seen_date: "2026-08-14",
  history: [{ date: "2026-08-14", added: ["Warrant Service Officer"], removed: [] }],
  population: 644644,
  agreement: { population_policed: 644644, operating_budget: null, agency_type: "(003) Local Police" },
  agreements: [{ model: "Warrant Service Officer", pdf_url: "https://github.com/appelson/Tracking_287g/blob/main/agreements/x/fdc-wso.pdf", date_signed: null, date_filename: "2026-07-28", ice_signer_name: null, ice_signer_title: "Deputy Director", ice_field_office: "Miami", lea_signer_name: null, moa_poc_name: null, moa_poc_email: null, moa_poc_phone: null, moa_poc_address: null, addendum_date: null, addendum_signer: null }],
});

export const TERMINATED: AgencyRecord[] = [
  base({ slug: "old-town-police-department-fl", name: "Old Town Police Department", agency_type: "Municipality", first_seen_date: "2025-03-04", terminated_date: "2025-10-20", history: [{ date: "2025-03-04", added: ["Task Force Model"], removed: [] }, { date: "2025-10-20", added: [], removed: ["Task Force Model"] }], status: "terminated" }),
];

export const PENDING: AgencyRecord[] = [
  base({ slug: "limbo-county-sheriffs-office-fl", name: "Limbo County Sheriff's Office", first_seen_date: "2025-06-01", history: [{ date: "2025-06-01", added: ["Task Force Model"], removed: [] }, { date: "2026-11-10", added: [], removed: ["Task Force Model"] }], status: "pending" }),
];

export const PROVENANCE: Provenance = {
  built: "2026-11-13T23:53:58.952Z",
  commit: "f6d16f5e",
  site: {
    id: "CC-BY-4.0",
    name: "Creative Commons Attribution 4.0 International",
    short: "CC BY 4.0",
    url: "https://creativecommons.org/licenses/by/4.0/",
    credit: "Recovered Factory / 287(g) Watch",
    attribution: "Recovered Factory / 287(g) Watch (287g.recoveredfactory.net)",
    attribution_url: "https://287g.recoveredfactory.net",
    contact: "davideads@recoveredfactory.net",
    license_note: "CC BY 4.0 covers 287(g) Watch's compilation of each dataset. Each upstream source keeps its own terms; see sources[].license on the dataset.",
  },
  roster: { snapshot: "sheets_20261110_211308", snapshot_date: "2026-11-10", url: "https://github.com/appelson/Tracking_287g/tree/main/sheets/sheets_20261110_211308", retrieved: "2026-11-13" },
  datasets: {
    agencies_csv: { file: "downloads/287g-agencies-latest.csv", sha256: "abc", bytes: 930246, records: 2499, as_of: "2026-11-10", sources: [], license: { id: "CC-BY-4.0", name: "CC BY", url: "https://creativecommons.org/licenses/by/4.0/", scope: "compilation" } },
    data_dictionary: { file: "downloads/287g-agencies-data-dictionary.csv", sha256: "def", bytes: 2476, records: 22, as_of: "2026-11-10", sources: [], license: { id: "CC-BY-4.0", name: "CC BY", url: "https://creativecommons.org/licenses/by/4.0/", scope: "compilation" } },
    interstates: {
      file: "interstates.json",
      sha256: "1a2b3c",
      bytes: 4096,
      records: 3,
      as_of: "2026-11-10",
      sources: [{ id: "census_roads", title: "TIGER/Line primary roads and cartographic boundary files, 2024", publisher: "U.S. Census Bureau", url: "https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html", license: null, cite: "" }],
      license: { id: "CC-BY-4.0", name: "CC BY", url: "https://creativecommons.org/licenses/by/4.0/", scope: "compilation" },
    },
  },
};

export const NEWS_FL: NewsBrief = {
  abbr: "FL",
  state: "Florida",
  built_at: "2026-09-15T23:29:25.780999+00:00",
  en: { tldr_html: '<p>Florida <b>expanded</b> its use of 287(g) partnerships, per <a href="https://www.example-news.com/story">one report</a>.</p>', summary_html: "" },
  es: { tldr_html: "<p>Florida amplió el uso de los acuerdos 287(g).</p>", summary_html: "" },
};

// A release that starts on the 1st and stops mid-month, like the real ones.
const ICE_DETAINERS: IceRecords = {
  first_date: "2025-10-01",
  last_date: "2026-03-06",
  counted: 151,
  duplicates_removed: 4,
  unplaced: 1,
  states: {
    FL: {
      total: 120,
      by_year: { "2025": 50, "2026": 70 },
      by_month: { "2025-10": 10, "2025-12": 40, "2026-01": 30, "2026-02": 35, "2026-03": 5 },
      by_outcome: { booked: 100, released: 10, declined_by_agency: 0, pending: 8, other: 2 },
      by_year_outcome: { "2025": { booked: 45, released: 5, declined_by_agency: 0, pending: 0, other: 0 }, "2026": { booked: 55, released: 5, declined_by_agency: 0, pending: 8, other: 2 } },
    },
    TX: { total: 30, by_year: { "2025": 30 }, by_month: { "2025-11": 30 }, by_outcome: { booked: 30, released: 0, declined_by_agency: 0, pending: 0, other: 0 }, by_year_outcome: { "2025": { booked: 30, released: 0, declined_by_agency: 0, pending: 0, other: 0 } } },
  },
};
const ICE_ARRESTS: IceRecords = {
  first_date: "2025-10-01",
  last_date: "2026-03-06",
  counted: 60,
  duplicates_removed: 1,
  unplaced: 0,
  states: { FL: { total: 60, by_year: { "2025": 20, "2026": 40 }, by_month: { "2025-11": 20, "2026-02": 40 }, by_criminality: { convicted: 20, pending_charges: 30, other: 10 }, by_year_criminality: { "2025": { convicted: 10, pending_charges: 5, other: 5 }, "2026": { convicted: 10, pending_charges: 25, other: 5 } } } },
};

// Three routes on the explorer's file format. Day n counts from 2025-01-01, and the file is as of day 678 (2026-11-10).
// Texas: its patrol's Task Force agreement covers all of it; El Paso's sheriff (a jail agreement) half.
// Florida: Collier's Task Force covers a third of I-10 there and Doral half of I-4; Old Town left before the as-of date.
// New Mexico: nothing. Coordinates are 1e-4 degree deltas.
export const INTERSTATES_RAW: RawDoc = {
  as_of: "2026-11-10",
  d0: "2025-01-01",
  now: 679,
  q: 10000,
  agencies: [
    ["Collier County Sheriff's Office", "collier-county-sheriffs-office-fl", "FL", "c", -1667, null, 63, 561],
    ["Doral Police Department", "doral-police-department-fl", "FL", "t", 62, null, 62, null],
    ["Old Town Police Department", "old-town-police-department-fl", "FL", "t", 62, 657, 62, null],
    ["El Paso County Sheriff's Office", "el-paso-county-sheriffs-office-tx", "TX", "c", 100, null, null, null],
  ],
  patrols: { TX: [400, "Texas Highway Patrol (DPS)", "texas-department-of-public-safety-tx", null] },
  meta: { unmatched: 7, roads_year: 2024, parents: [] },
  state_boxes: { TX: [-106.6, 25.8, -93.5, 36.5], FL: [-87.6, 24.5, -80, 31], NM: [-109, 31.3, -103, 37] },
  routes: [
    {
      r: "I-10", n: 10, states: ["TX", "FL"], len: 4000, pieces: [[0, 4000]], cities: [[200, "El Paso", 2, 0], [3900, "Jacksonville", 2, 0]], bbox: [-100, 30, -82, 30],
      segs: [
        ["TX", 500, 0, [3], 0, 500, [-1000000, 300000, 5000, 0]],
        ["TX", 500, 0, [], 500, 1000, [-995000, 300000, 5000, 0]],
        ["FL", 1000, 0, [0], 1000, 2000, [-850000, 300000, 10000, 0]],
        ["FL", 2000, 0, [], 2000, 4000, [-840000, 300000, 20000, 0]],
      ],
    },
    {
      r: "I-4", n: 4, states: ["FL"], len: 1000, pieces: [[0, 1000]], cities: [], bbox: [-82, 28, -81, 28],
      segs: [
        ["FL", 500, 0, [1], 0, 500, [-820000, 280000, 5000, 0]],
        ["FL", 500, 0, [2], 500, 1000, [-815000, 280000, 5000, 0]],
      ],
    },
    {
      r: "I-25", n: 25, states: ["NM"], len: 2000, pieces: [[0, 2000]], cities: [], bbox: [-106.6, 32, -106.6, 35],
      segs: [["NM", 2000, 0, [], 0, 2000, [-1066000, 350000, 0, -30000]]],
    },
  ],
};

export const COLLIER_PDF = "https://github.com/appelson/Tracking_287g/blob/main/agreements/x/collier-jem.pdf";
const COLLIER_TEXT: AgreementText = {
  pdf_url: COLLIER_PDF,
  pdf_sha: "abc123",
  model: "JEM",
  snapshot_date: "2026-11-10",
  pages: 12,
  chars: 9000,
  quality: "text",
  template_revised: "06/04/2025",
  sections: [
    { id: "preamble", heading: "Opening", page: 1, paragraphs: ["MEMORANDUM OF AGREEMENT", "This Memorandum of Agreement is between ICE and the Collier County Sheriff's Office."] },
    { id: "I", heading: "I. PURPOSE", page: 1, paragraphs: ["The purpose of this MOA is to set forth the terms under which LEA personnel perform immigration officer functions."] },
    { id: "V", heading: "V. DESIGNATION OF AUTHORIZED FUNCTIONS", page: 2, paragraphs: ["Approved participating LEA personnel will be authorized to perform only those immigration officer functions set forth in Appendix A.", "• The power to serve warrants of arrest for immigration violations."] },
    { id: "X", heading: "X. COSTS AND EXPENDITURES", page: 4, paragraphs: ["The LEA is responsible for personnel expenses, including salaries and benefits.", "ICE will provide the training at no cost to the LEA."], paragraph_pages: [4, 5] },
    { id: "XVIII", heading: "XVIII. EFFECTIVE DATE, SUSPENSION, AND TERMINATION OF THIS MOA", page: 8, paragraphs: ["This MOA becomes effective upon signature of both parties and remains in effect until either party terminates or suspends it."] },
    { id: "appendix-b", heading: "APPENDIX B: COMPLAINT PROCEDURE", page: 10, paragraphs: ["Complaints may be sent to ICEOPRIntake@ice.dhs.gov or 1-877-246-8253.", "For the LEA: Jane Doe, Public Information Officer, jane@example.gov"] },
  ],
};

export function fixtureData(): McpData {
  const all = [...ACTIVE, ...TERMINATED, ...PENDING];
  return {
    active: ACTIVE,
    terminated: TERMINATED,
    pending: PENDING,
    bySlug: new Map(all.map((a) => [a.slug, a])),
    stateMeta: new Map([["FL", { state: "FL", local_le_agencies: 333, participating: 264, pct: 0.7927927927927928, population_served: 20298755, state_local_population: 23712848, has_state_patrol: true }]]),
    stateNames: { FL: "Florida", NM: "New Mexico", TX: "Texas" },
    provenance: PROVENANCE,
    redirects: { "goliad-county-sheriffs-office-tx-1": "collier-county-sheriffs-office-fl" },
    resolveMoaUrl: (url) => (url ? url.replace("/tree/main/agreements/x/FLORIDA/Collier", "/blob/main/agreements/x/collier-jem.pdf") : url),
    news: async (abbr) => (abbr === "FL" ? { brief: NEWS_FL, file: "news/FL.json", sha256: "feed" } : null),
    historyStart: "2021-01-13",
    iceRecords: { detainers: ICE_DETAINERS, arrests: ICE_ARRESTS },
    // Collier's agreement has text; the Department of Corrections' PDF is a scan with none.
    agreementText: async (url) =>
      url === COLLIER_PDF
        ? { text: COLLIER_TEXT, file: "moa_text/collier.json", sha256: "c0ffee" }
        : url.endsWith("fdc-wso.pdf")
          ? { text: { ...COLLIER_TEXT, pdf_url: url, model: "WSO", quality: "none", pages: 9, chars: 0, template_revised: undefined, sections: [] }, file: "moa_text/fdc.json", sha256: "decaf" }
          : null,
    interstates: async () => ({ model: decode(INTERSTATES_RAW), file: "interstates.json", sha256: "1a2b3c" }),
  };
}

export function withStateAgency(data: McpData): McpData {
  return { ...data, active: [...data.active, STATE_AGENCY], bySlug: new Map([...data.bySlug, [STATE_AGENCY.slug, STATE_AGENCY]]) };
}

export const CTX = { origin: "https://staging.287g.recoveredfactory.net", dataOrigin: "https://staging.287g.recoveredfactory.net" };
