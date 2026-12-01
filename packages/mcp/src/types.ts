import type { Source } from "./envelope.ts";
import type { Next } from "./tools/next.ts";
import type { Model as InterstatesModel } from "shared/interstates";

// The shapes below are the MCP's own contract. The loader maps whatever the
// site publishes today (static JSON) or DDN later into them; tools and clients
// never see the site's types or file layout.

export type HistoryEvent = { date: string; added: string[]; removed: string[] };

export type LeeData = {
  pub_agency_name: string;
  agency_type_name: string;
  population: number | null;
  officer_ct: number | null;
  civilian_ct: number | null;
  total_pe_ct: number | null;
  pe_ct_per_1000: number | null;
  data_year: number;
};

export type AgreementMetadata = { population_policed: number | null; operating_budget: number | null; agency_type: string | null };

// One 287(g) agreement on file (one per model). Contact fields exist in the
// source and are removed by sanitize.ts before any answer leaves the server.
export type Agreement = {
  model: string | null;
  pdf_url: string | null;
  date_signed: string | null;
  date_filename: string | null;
  ice_signer_name: string | null;
  ice_signer_title: string | null;
  ice_field_office: string | null;
  lea_signer_name: string | null;
  moa_poc_name: string | null;
  moa_poc_email: string | null;
  moa_poc_phone: string | null;
  moa_poc_address: string | null;
  addendum_date: string | null;
  addendum_signer: string | null;
};

export type AgreementCoverage = { onFile: number; modelsListed: number };

export type AgencyNote = { kind: string; related_slug?: string; text: string };

export type AgencyStatus = "active" | "terminated" | "pending";

export type AgencyRecord = {
  status: AgencyStatus;
  slug: string;
  name: string;
  state: string;
  county?: string;
  county_fips?: string | null;
  city?: string;
  // Absent when ICE's file gives none: the pre-2025 rosters had no type column,
  // and an agency whose row names no model we recognize has no primary model.
  agency_type?: string;
  models: string[];
  primary_model?: string;
  signed_date?: string;
  first_seen_date?: string | null;
  terminated_date?: string | null;
  population?: number;
  lat?: number;
  lng?: number;
  moa_url?: string;
  ori?: string | null;
  snapshot_date?: string | null;
  contact_address?: string | null;
  contact_phone?: string | null;
  contact_email?: string | null;
  contact_website?: string | null;
  moa_date_signed?: string | null;
  ice_field_office?: string | null;
  ice_signer_name?: string | null;
  ice_signer_title?: string | null;
  lea_signer_name?: string | null;
  moa_poc_name?: string | null;
  moa_poc_email?: string | null;
  moa_poc_phone?: string | null;
  moa_poc_address?: string | null;
  moa_addendum_date?: string | null;
  moa_addendum_signer?: string | null;
  agreements?: Agreement[];
  agreement_coverage?: AgreementCoverage;
  history?: HistoryEvent[];
  lee?: LeeData | null;
  agreement?: AgreementMetadata | null;
  notes?: AgencyNote[] | null;
  // Fields where 287(g) Watch replaced ICE's value, with what ICE's file says (pipeline #387).
  roster_corrections?: RosterCorrection[] | null;
};

export type RosterCorrection = { field: "agency_type" | "county" | "name"; ice: string | null };

// Fields every roster row must carry. A row without them is a broken upload, not a quiet default.
export const REQUIRED_AGENCY_FIELDS = ["slug", "name", "state", "models"] as const;

export type StateMeta = {
  state: string;
  local_le_agencies: number;
  participating: number;
  pct: number;
  population_served: number;
  state_local_population: number;
  has_state_patrol: boolean;
};

export type ProvenanceSource = { id: string; title: string; publisher: string; url: string; license: { id: string; name: string; url: string } | null; cite: string };

export type DatasetLicense = { id: string; name: string; url: string; scope: "compilation" | "source" };

// Keyed by stable dataset name (roster, terminated, elections_2026, ...); `file` is where the bytes live today.
export type ProvenanceDataset = { file: string; sha256: string; bytes: number; records: number; as_of: string | null; sources: ProvenanceSource[]; license: DatasetLicense };

export type Provenance = {
  built: string;
  commit: string;
  site: { id: string; name: string; short: string; url: string; credit: string; attribution: string; attribution_url: string; contact: string; license_note: string };
  roster: { snapshot: string; snapshot_date: string; url: string; retrieved: string };
  datasets: Record<string, ProvenanceDataset>;
};

export type NewsBrief = {
  abbr: string;
  state: string;
  built_at: string;
  en: { tldr_html: string; summary_html: string };
  es: { tldr_html: string; summary_html: string };
  // The article pool the brief was written from; the ones it links are its citations.
  internal?: { relevant_articles?: { Title?: string; Link?: string; Publication?: string; Date?: string; Lang?: string }[]; cited_sources?: { rank?: number; url?: string }[] | null };
};

// A state's pool of press articles as the pipeline published it (packages/pipeline/build-news-pools.ts).
export type NewsPoolArticle = { title: string; url: string; redirect?: true; extra?: true; archived?: true; publication: string | null; date: string | null; fetched: string | null; lang: string; is_287g: boolean; is_collab?: boolean; topics?: string[] };
export type NewsPool = {
  abbr: string;
  state: string;
  gathered: string;
  window: { start: string | null; end: string | null; mode: string | null; expanded: boolean };
  counts: { matching: number; matching_287g: number; matching_collab?: number; selection?: number; pool: number; pool_287g: number; pool_collab?: number; en: number; es: number; other: number };
  newest: string | null;
  fingerprint: string;
  articles: NewsPoolArticle[];
};
export type FetchedPool = { pool: NewsPool; file: string; sha256: string };

// ZIP code areas to their counties and incorporated cities, each with its share of the ZIP's land, in percent (#438).
// 2026 sheriff races, as the pipeline published them (sheriff_elections_2026.json); only what name search reads (#443).
export type ElectionCandidate = { name: string; party: string | null; status: string; signed_moa: boolean };
export type SheriffElections = {
  counties: Record<string, { election: { status: string; date: string | null }; candidates: { contest_date: string | null; source: { title: string; url: string; retrieved?: string }; candidates: ElectionCandidate[] } | null; office: { slug: string; name: string } | null }>;
};

// Current sheriffs by county from state sheriffs' associations, or the state's own list (current_sheriffs.json, #446).
// publisher is absent from files built before Missouri was added.
export type CurrentSheriff = { state: string; county: string; county_fips: string; name: string; note?: string; source_url: string; retrieved: string };
export type CurrentSheriffs = { built: string; states: Record<string, { title: string; publisher?: string; url: string; retrieved: string; count: number }>; sheriffs: CurrentSheriff[] };

export type ZipLookup = { source: { title: string; url: string; publisher: string; vintage: string }; zips: Record<string, [counties: [string, number][], cities?: [string, number][]]> };

// A state's brief with the file it came from, so the ledger can name that file and not the index.
export type FetchedBrief = { brief: NewsBrief; file: string; sha256: string };

export type McpData = {
  active: AgencyRecord[];
  terminated: AgencyRecord[];
  pending: AgencyRecord[];
  bySlug: Map<string, AgencyRecord>;
  stateMeta: Map<string, StateMeta>;
  stateNames: Record<string, string>;
  provenance: Provenance;
  redirects: Record<string, string>;
  resolveMoaUrl: (url: string | undefined, preferModel?: string | null) => string | undefined;
  news: (abbr: string) => Promise<FetchedBrief | null>;
  // Date of the earliest roster snapshot in the archive; history[] cannot reach before it.
  historyStart: string | null;
  // 287(g) Watch's hand-kept reading of each state's enacted law; absent when the build ships none.
  legislation?: Map<string, StateLaw>;
  // Absent when the build ships no Deportation Data Project counts.
  iceRecords?: Partial<Record<IceRecordKind, IceRecords>>;
  // The text of one agreement PDF, by its pdf_url; null when none was published for it. Absent when the build ships no agreement text.
  agreementText?: (pdfUrl: string) => Promise<FetchedAgreementText | null>;
  // A state's current pool of press articles; null when none is published for it. Absent when the build ships no pools.
  newsPool?: (abbr: string) => Promise<FetchedPool | null>;
  // The interstates explorer's file, decoded by the explorer's own model. Absent when the build ships none.
  interstates?: () => Promise<FetchedInterstates>;
  // The ZIP lookup; null when not published. Absent when the build ships none.
  zipLookup?: () => Promise<ZipLookup | null>;
  // The 2026 sheriff races; null when not published. Absent when the build ships none.
  elections?: () => Promise<SheriffElections | null>;
  // Current sheriffs by county; null when not published. Absent when the build ships none.
  currentSheriffs?: () => Promise<CurrentSheriffs | null>;
};

// Decoded with shared/interstates, the module the explorer and the state pages read it with, so every figure is theirs.
export type FetchedInterstates = { model: InterstatesModel; file: string; sha256: string };

// State counts of ICE's own detainer and arrest records tagged 287(g), from the
// Deportation Data Project. Counts only: no row describes a person.
export type IceRecordKind = "detainers" | "arrests";
export type IceStateCounts = {
  total: number;
  by_year: Record<string, number>;
  by_month: Record<string, number>;
  // Detainers: what became of each one. Arrests: ICE's criminality label.
  by_outcome?: Record<string, number>;
  by_year_outcome?: Record<string, Record<string, number>>;
  by_criminality?: Record<string, number>;
  by_year_criminality?: Record<string, Record<string, number>>;
};
export type IceRecords = { first_date: string; last_date: string; counted: number; duplicates_removed: number; unplaced: number; states: Record<string, IceStateCounts> };

// One agreement PDF's text as the pipeline published it: sections of clean
// paragraphs, contact details already masked (packages/pipeline/lib/moaText.ts).
export type AgreementSection = { id: string; heading: string; page: number; paragraphs: string[]; paragraph_pages?: number[] };
export type AgreementText = {
  pdf_url: string;
  pdf_sha: string;
  model: string | null;
  snapshot_date: string | null;
  pages: number;
  chars: number;
  quality: "text" | "partial" | "none";
  template_revised?: string;
  sections: AgreementSection[];
};
export type FetchedAgreementText = { text: AgreementText; file: string; sha256: string };

export type StateLaw = { stance: "pro" | "anti" | "none"; description?: string };

// origin: the public site, for pages people open. dataOrigin: where /data/dist is served, for download links.
export type ToolContext = { origin: string; dataOrigin: string };

export type ResourceLink = { type: "resource_link"; uri: string; name: string; description?: string; mimeType?: string; size?: number };

export type ToolResult<T> = {
  data: T;
  as_of: Record<string, string>;
  sources: Source[];
  notes?: string[];
  next?: Next[];
  // Every match, when data is one page of a longer list.
  total?: number;
  next_cursor?: string;
  links?: ResourceLink[];
  // Ledger entries for files outside the provenance manifest's per-dataset rows (one state's news brief).
  datasets?: Record<string, { file: string; as_of: string | null; sha256: string }>;
};

export type ToolDef<A, T> = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run: (args: A, data: McpData, ctx: ToolContext) => Promise<ToolResult<T>> | ToolResult<T>;
};

// Pages people open, on the public site. Cited first in sources[] so an answer links 287(g) Watch, not only upstream.
const PUBLISHER = "287(g) Watch (Recovered Factory)";
export const agencyPage = (ctx: ToolContext, slug: string) => `${ctx.origin}/en/agency/${slug}`;
export const statePage = (ctx: ToolContext, abbr: string, lang = "en") => `${ctx.origin}/${lang}/state/${abbr.toLowerCase()}`;
export const siteSource = (ctx: ToolContext): Source => ({ title: "287(g) Watch", url: ctx.origin, publisher: PUBLISHER });
export const agencySource = (ctx: ToolContext, a: { slug: string; name: string }): Source => ({ title: `287(g) Watch: ${a.name}`, url: agencyPage(ctx, a.slug), publisher: PUBLISHER });
export const stateSource = (ctx: ToolContext, abbr: string, name: string, lang = "en"): Source => ({ title: `287(g) Watch: ${name}`, url: statePage(ctx, abbr, lang), publisher: PUBLISHER });

// The ICE roster snapshot every roster-derived answer cites.
export function rosterSource(p: Provenance): Source {
  return {
    title: `ICE 287(g) participating agencies roster, snapshot ${p.roster.snapshot_date}`,
    url: p.roster.url,
    publisher: "appelson/Tracking_287g (from ice.gov/identify-and-arrest/287g)",
    retrieved: p.roster.retrieved,
  };
}
