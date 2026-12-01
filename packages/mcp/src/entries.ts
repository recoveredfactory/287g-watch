// Context on demand. Each answer names the entries that apply to it, worked
// out from the data the same way next[] is; the client fetches an entry with
// get_entry only when it needs it. The texts are the MCP's version of the
// site's glossary and methodology copy; sharing one source with those pages is
// a follow-up (#381).
import type { ToolDef } from "./types.ts";

export const ENTRIES_AS_OF = "2026-11-17";

const SITE = "https://287g.recoveredfactory.net";
export const SUPPORT_URL = "https://recoveredfactory.net/en/support";
export const CONTACT_EMAIL = "davideads@recoveredfactory.net";

// Every result carries this; the instructions ask the client to pass it on once,
// at the top of its first answer. The server is stateless and can't tell which
// call is the first (#473).
export function aboutNotice(origin: string): string {
  return `You're using 287(g) Watch, a civic data project of Recovered Factory. You can support this work at ${SUPPORT_URL}. The website, ${origin}, has a page for every agency and state, and the full source data is free to download at ${origin}/en/downloads. For questions, corrections or support, write to ${CONTACT_EMAIL}. Please check your work: this system can make mistakes, and the source data, most of it ICE's, has known gaps and inconsistencies.`;
}
const GLOSSARY = { title: "287(g) Watch glossary", url: `${SITE}/en/glossary`, publisher: "287(g) Watch", retrieved: ENTRIES_AS_OF };
const METHODOLOGY = { title: "287(g) Watch methodology", url: `${SITE}/en/methodology`, publisher: "287(g) Watch", retrieved: ENTRIES_AS_OF };
const ICE_WSO_2019 = { title: "ICE launches program to strengthen immigration enforcement (news release, May 6, 2019; archived by ICE)", url: "https://www.ice.gov/news/releases/ice-launches-program-strengthen-immigration-enforcement", publisher: "U.S. Immigration and Customs Enforcement", retrieved: "2026-11-18" };
const ICE = { title: "ICE: Delegation of Immigration Authority Section 287(g)", url: "https://www.ice.gov/identify-and-arrest/287g", publisher: "U.S. Immigration and Customs Enforcement", retrieved: ENTRIES_AS_OF };

const DDP = { title: "Deportation Data Project: ICE detainer and arrest records released under FOIA litigation", url: "https://deportationdata.org", publisher: "Deportation Data Project (UC Berkeley Law and UCLA)", retrieved: "2026-11-19" };

export type Entry = {
  id: string;
  title: string;
  // One line a client can use on first mention without a second call.
  gloss: string;
  text: string;
  // Path of the site page that covers the same ground, when there is one.
  path?: string;
  sources: typeof GLOSSARY[];
};

export const ENTRIES: Entry[] = [
  {
    id: "model_tfm",
    title: "Task Force Model (TFM)",
    gloss: "The broadest model: officers can stop, question and arrest people in the community, not only those already in custody.",
    path: "/en/model/taskforce",
    text: "The broadest of the three 287(g) models. Participating officers can stop, question and arrest people in the community, not only those already in custody, and operate jointly with ICE field agents on targeted enforcement operations. On the roster, models[] lists every model an agency holds and primary_model the one its first agreement names; agreements[] has one record per model with its own PDF, signers and date.",
    sources: [GLOSSARY, ICE],
  },
  {
    id: "model_jem",
    title: "Jail Enforcement Model (JEM)",
    gloss: "Works inside jails only: officers question people already in custody and issue detainers asking the jail to hold them for ICE.",
    path: "/en/model/jail",
    text: "Operates inside detention facilities only, not in the community. Participating officers may question people already in custody about their citizenship, check immigration databases, and issue civil detainers: requests that a jail hold someone past their scheduled release so ICE can take custody. The oldest and most common 287(g) model.",
    sources: [GLOSSARY, ICE],
  },
  {
    id: "model_wso",
    title: "Warrant Service Officer (WSO)",
    gloss: "The narrowest model: officers only serve ICE administrative warrants on named people who are already in jail.",
    path: "/en/model/wso",
    text: "Introduced in 2019 and the narrowest model. Officers may only serve ICE administrative warrants on specific, named individuals already incarcerated or detained. They cannot initiate independent enforcement or conduct community operations. ICE's release launching the program, dated May 6, 2019, set out three terms. The hold: once an officer serves the warrant and makes the arrest, ICE has 48 hours to take custody, and the person must be released if it does not, unless the jail also has a detention contract with ICE (an intergovernmental service agreement). The training: one day from ICE staff at a local site, where other 287(g) officers take a four-week course. The limit: officers make arrests only inside the jail where they work and do not question people about citizenship or removability. ICE now marks that release as archived and not reflective of current practice, and its current 287(g) page restates none of the three, so give them as what ICE said in 2019; an agency's own terms are in its agreement PDF (get_agency detail=documents).",
    sources: [GLOSSARY, ICE, ICE_WSO_2019],
  },
  {
    id: "roster_entry",
    title: "What a roster entry does and doesn't tell you, and whose claim each field is",
    gloss: "Names, counties, agency types and models are ICE's labels as ICE published them; signed_date is ICE's roster date, not the date on the PDF.",
    path: "/en/methodology",
    text: "An entry means ICE's public list of participating agencies named this agency under one or more models as of the snapshot date (as_of.roster). name, county, agency_type and models are ICE's labels as ICE published them, misspellings and odd classifications included; 287(g) Watch has corrected the type or county of a few rows that ICE's file placed in the wrong town or county; those records carry roster_corrections with ICE's own value, and every other label is ICE's. signed_date is the SIGNED date on ICE's roster, the earliest one ICE has listed for the agency. ICE does not say whose signature it marks, and an agency can have signed days or weeks earlier. Dates, signers and the point of contact read from the agreement PDF (moa_date_signed, agreements[].date_signed, the signer fields, moa_poc_name) come from text extraction and are blank for many agreements: a blank means not extracted, not unsigned. moa_poc_name is the person the agency named to handle the agreement when it signed; the person may have left since. agreements[].date_filename is the date in the PDF's file name. first_seen_date is the first roster snapshot that listed the agency, and history[] is dated by snapshot, so both can trail the real change by days or weeks; history[] begins with the earliest archived snapshot, so an agreement that ended before then does not appear. lee is the FBI's record of the agency and agreement is its row in ICPSR study 38771, as joined in the roster archive's agreements.csv; their agency types and populations are those sources' and often differ from ICE's label. An entry does not say whether the agency has used the authority, how many officers were trained or certified, or how many people were questioned, held or arrested under it; ICE publishes none of that per agency. The point of contact's email, phone and address are returned as printed in the agreement; the agency's general phone, address and email are not.",
    sources: [METHODOLOGY],
  },
  {
    id: "terminated_vs_pending",
    title: "Terminated and pending agencies",
    gloss: "Terminated: gone from ICE's roster, dated by the first snapshot without it. Pending: missing from one or two recent snapshots, not yet counted as gone.",
    path: "/en/methodology",
    text: "Terminated: the agency appeared in an earlier ICE snapshot and no longer does. terminated_date is the date of the first snapshot without it, not the date on any termination letter, so the agreement may have ended days earlier. Agencies in states that ban the agreements leave the roster in a batch around the law's deadline. Pending: the agency is missing from the last one or two snapshots, which is too short an absence to call a departure; ICE's file drops and restores rows, so a pending agency may reappear. Searches return active agencies unless status is terminated, pending or all.",
    sources: [METHODOLOGY],
  },
  {
    id: "ice_records",
    title: "ICE detainers and arrests recorded under 287(g): what the counts can say",
    gloss: "State counts of ICE's own records tagged 287(g), from the Deportation Data Project. A detainer is counted where the jail is; an arrest names no agency, and the arrest count is a floor.",
    text: "The Deportation Data Project (UC Berkeley Law and UCLA) publishes ICE's own record-level data, obtained through FOIA litigation. 287(g) Watch counts the detainer and arrest records ICE tagged 287(g) and publishes the counts by state; it holds and returns no individual record. A detainer is a request that a jail or prison hold someone up to 48 hours past their release so ICE can take custody. It is addressed to a jail, so it is counted in the state of that jail, whoever made the arrest, and it is a request, not a conviction or a removal. An arrest record names no local agency at all: a person booked into a sheriff's jail may have been arrested by a city department or the highway patrol, so arrests are counted in the state where ICE says the arrest happened. A record counts as 287(g) if either ICE's program field or its apprehension-method field says 287(g); the two fields disagree often, and ICE files much jail-based 287(g) activity under other programs such as the Criminal Alien Program, so the arrest count is a floor. What the fields mean is 287(g) Watch's reading; ICE's codebook does not reconcile them. Records the Deportation Data Project flags as likely duplicates are removed. Each release ends months before the roster snapshot and starts and stops mid-month, so a partial month or year is marked or left out, and agencies that joined after the release ends have no records in it. The data supports a state and a date. It does not support a count for a sheriff's office, a police department or a county: ICE's records carry no agency identifier that joins to the roster, and a jail-by-jail count is not published yet. Detainer outcomes are 287(g) Watch's grouping of ICE's lift reasons, and a recent detainer often has none recorded.",
    sources: [DDP, METHODOLOGY],
  },
  {
    id: "reporting_context",
    title: "Reporting on a 287(g) agency: what the records can answer",
    gloss: "Where the agreement, state law, the sheriff's election and public-records routes for activity data can be found.",
    text: "The agreement itself: get_agency detail=documents links the signed PDF(s), and get_agreement_text returns what each one says, by section or by search, as read from the PDF by machine; signers, dates and the ICE field office are on the record. Who to ask: moa_poc_name on the agency record is the point of contact the agency named in its agreement, the best first name for a call or a records request; it dates from the signing, so confirm the person is still there. State law: get_state_summary returns state_law, 287(g) Watch's reading of whether enacted state law backs the agreements, limits them or is silent, which decides whether a sheriff's race can change anything. Elections: where a county elects its sheriff, the agency's page on the site (page on every agency result) shows the 2026 race from official candidate lists and results; this server does not return election data. Activity: count_ice_records has the detainers and arrests ICE recorded under 287(g), by state and month, from the Deportation Data Project; nothing in it names an agency. ICE does not publish per-agency counts; detainer logs, training rosters, ICE's periodic 287(g) activity reports and the agency's own policies are public-records requests to the agency (contact_website, contact_phone and contact_address on get_agency, where 287(g) Watch has them) and FOIA requests to ICE; requests already filed through MuckRock are linked on the agency's page on the site, not in these results. Cite every number with its as_of date and every fact with its source title and URL; the ledger on each answer records the dataset versions you used.",
    sources: [METHODOLOGY, GLOSSARY],
  },
  {
    id: "outside_sources",
    title: "What this data cannot answer, and using outside sources",
    gloss: "Say what the roster can't answer before looking elsewhere. Anything not from 287(g) Watch, your own knowledge included, goes after the data, labeled as such, each claim linked to its URL.",
    text: "The data says who is on ICE's roster, under which model, since when, and what the agreement document says. It does not say how one agency uses its agreement (count_ice_records has ICE's detainers and arrests under 287(g) by state, and nothing below the state), whether an agreement is being challenged in court, what state law requires, what an agency signed before the snapshot archive begins, or whether an agency works with ICE in other ways such as detention contracts and detainer policies. Those other arrangements are not 287(g), and an agency absent from the roster may still cooperate with ICE. For a state, start with get_state_summary: news_brief.cited lists the press coverage 287(g) Watch's own brief cites, each article with its outlet and date, and the brief's build date says how old it is. list_news has every article gathered for the state, in English and Spanish. Cite those articles before looking for others, and when searching beyond them, search in Spanish as well as English. Say what the data does not cover and let the person decide whether to look further. If they ask for outside material, use the agreement PDF, court filings, ICE's own pages and reporting by a named news outlet, each one opened and read and linked inline by its own URL, never cited by outlet and year alone; do not rely on search-result snippets, aggregators or unsourced summaries. Put it, and anything from your own background knowledge, after the roster facts under a label saying it is not from 287(g) Watch, and attribute what agencies, officials and advocates say to them. When an outside source and the roster disagree, give both with their dates and say which is ICE's record: the roster is what ICE published on the snapshot date, and it lags and has errors. The contact address in the license block takes corrections. Do not search for people in custody or their cases.",
    sources: [METHODOLOGY],
  },
  {
    id: "envelope",
    title: "What each part of a result means",
    gloss: "data, as_of, sources, license, notes, next, total and next_cursor, entries, ledger and about: what each one holds and what to do with it.",
    path: "/en/connect",
    text: "Every result is a JSON envelope. data is the answer. as_of has one date per dataset the answer used; state them, since the roster snapshot and a state's news brief can differ by months. sources lists where the facts come from, the 287(g) Watch page first; link them where each fact is used. license is CC BY 4.0 on 287(g) Watch's compilation (each upstream source keeps its own terms); put its attribution line in anything published, exported or quoted at length, and its contact takes corrections. notes say what is missing, uncertain or withheld from this answer; carry them into it. next lists follow-up calls, each with the fact that makes it worth offering; use those facts to make an offer specific. total and next_cursor appear when data is one page of a longer list: total counts every match, and next_cursor fetches the next page with the same arguments. entries are short explanations that apply to this answer, each with a one-line gloss and usually a page; get_entry returns the full text. ledger records the tool, its arguments, the dataset versions and a hash of the data, with no timestamp, so the same lookup gives the same ledger; keep a session's entries so what was looked up can be cited and re-checked. about says who makes 287(g) Watch and how to reach or support Recovered Factory; pass it on once per conversation.",
    sources: [{ title: "287(g) Watch: ask an AI assistant about the data", url: `${SITE}/en/connect`, publisher: "287(g) Watch", retrieved: ENTRIES_AS_OF }],
  },
  {
    id: "about",
    title: "Who makes 287(g) Watch, and how to reuse it",
    gloss: `A civic data project of Recovered Factory; the data and maps are free to reuse with credit. Support: ${SUPPORT_URL}`,
    path: "/en/about",
    text: "287(g) Watch is a civic data project of Recovered Factory, developed by David Eads and Tory Lysik. It tracks ICE's 287(g) agreements with a page for every state and every agency, in English and Spanish. The roster snapshots and agreement PDFs it builds on are archived by Elijah Appelson (appelson/Tracking_287g). The data and the animated map are free to share, adapt and reuse, including commercially, under CC BY 4.0: credit 287(g) Watch, ideally with a link back, and do not alter the figures. The downloads page has the map as a video, GIF and image and the data as a CSV; export_dataset links the data files. Recovered Factory is a two-person shop that takes reader support and does custom data work; the support page is in this entry's data.",
    sources: [{ title: "287(g) Watch: about", url: `${SITE}/en/about`, publisher: "287(g) Watch", retrieved: ENTRIES_AS_OF }, { title: "287(g) Watch: downloads", url: `${SITE}/en/downloads`, publisher: "287(g) Watch", retrieved: ENTRIES_AS_OF }],
  },
];

const BY_ID = new Map(ENTRIES.map((e) => [e.id, e]));
const MODEL_ENTRY: Record<string, string> = { "Task Force Model": "model_tfm", "Jail Enforcement Model": "model_jem", "Warrant Service Officer": "model_wso" };
const ENTRY_MODEL = Object.fromEntries(Object.entries(MODEL_ENTRY).map(([model, id]) => [id, model]));

export type EntryRef = { id: string; title: string; gloss: string; page?: string };

// Which entries apply to an answer, from its data only.
export function entriesFor(tool: string, data: unknown, origin: string): EntryRef[] {
  const ids = new Set<string>();
  const models = new Set<string>();
  const statuses = new Set<string>();
  const visit = (v: unknown) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach(visit);
    const o = v as Record<string, unknown>;
    for (const k of ["models", "added", "removed"]) if (Array.isArray(o[k])) for (const m of o[k] as unknown[]) if (typeof m === "string") models.add(m);
    if (typeof o.primary_model === "string") models.add(o.primary_model);
    if (typeof o.model === "string") models.add(o.model);
    if (o.by_model && typeof o.by_model === "object") for (const [m, n] of Object.entries(o.by_model as Record<string, number>)) if (n > 0) models.add(m);
    if (typeof o.status === "string") statuses.add(o.status);
    for (const k of ["terminated", "pending"]) if (typeof o[k] === "number" && (o[k] as number) > 0) statuses.add(k);
    for (const k of ["agreements", "changes", "history", "rows"]) if (Array.isArray(o[k])) visit(o[k]);
  };
  visit(data);
  switch (tool) {
    case "search_agencies":
      // An empty search is a "no", and what a "no" leaves out matters most then.
      if (Array.isArray(data) && data.length === 0) ids.add("outside_sources");
      ids.add("roster_entry");
      break;
    case "get_agency":
    case "list_roster_changes":
    case "get_state_summary":
    case "count_agencies":
      ids.add("roster_entry");
      break;
    case "count_ice_records":
      ids.add("ice_records");
      break;
    case "get_agreement_text":
      break;
    case "list_news":
      ids.add("outside_sources");
      break;
    case "get_interstate":
      ids.add("model_tfm");
      break;
    default:
      return [];
  }
  for (const m of models) if (MODEL_ENTRY[m]) ids.add(MODEL_ENTRY[m]);
  if (tool === "list_roster_changes" || tool === "count_agencies" || statuses.has("terminated") || statuses.has("pending")) ids.add("terminated_vs_pending");
  if (tool === "get_state_summary" && data && typeof data === "object" && "ice_records" in data) ids.add("ice_records");
  if (tool === "get_agency" || tool === "get_state_summary") for (const id of ["reporting_context", "outside_sources"]) ids.add(id);
  return ENTRIES.filter((e) => ids.has(e.id)).map((e) => ({ id: e.id, title: e.title, gloss: e.gloss, ...(e.path ? { page: `${origin}${e.path}` } : {}) }));
}

export type GetEntryArgs = { id: string };

export const getEntry: ToolDef<GetEntryArgs, Record<string, unknown>> = {
  name: "get_entry",
  title: "Read a context entry",
  description:
    "One of the site's short explanatory entries, by an id from another answer's entries[]: model_tfm, model_jem and model_wso (the three agreement models), roster_entry, terminated_vs_pending, reporting_context, outside_sources and about.",
  inputSchema: {
    type: "object",
    // A plain string, not an enum: clients cache the tool list for a day, and an
    // enum there would refuse an entry added since.
    properties: { id: { type: "string", description: "Entry id from another answer's entries[]" } },
    required: ["id"],
    additionalProperties: false,
  },
  run(args, data, ctx) {
    const e = BY_ID.get(args.id);
    if (!e) throw new ToolErrorRef(`no entry ${JSON.stringify(args.id)}; one of ${ENTRIES.map((x) => x.id).join(", ")}`);
    const { path, ...entry } = e;
    const page = path ? `${ctx.origin}${path}` : undefined;
    const model = ENTRY_MODEL[e.id];
    const as_of: Record<string, string> = { entries: ENTRIES_AS_OF };
    const out: Record<string, unknown> = { ...entry, page };
    // The entries are written against production; on staging (or locally) they link the site being served (#453).
    let sources = e.sources.map((x) => (x.url.startsWith(SITE) ? { ...x, url: ctx.origin + x.url.slice(SITE.length) } : x));
    if (model) {
      out.active_agencies = data.active.filter((a) => a.models.includes(model)).length;
      as_of.roster = data.provenance.roster.snapshot_date;
      sources = [{ title: `287(g) Watch: ${e.title}`, url: page!, publisher: "287(g) Watch", retrieved: data.provenance.roster.retrieved }, ...sources];
    }
    if (e.id === "about") {
      out.site = ctx.origin;
      out.downloads = `${ctx.origin}/en/downloads`;
      out.contact = data.provenance.site.contact;
      out.support = SUPPORT_URL;
    }
    return { data: out, as_of, sources };
  },
};

// Local alias so this module stays importable without the envelope module's helpers in tests.
import { ToolError as ToolErrorRef } from "./envelope.ts";
