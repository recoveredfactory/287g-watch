import { ToolError } from "../envelope.ts";
import { nearestSlugs } from "../suggest.ts";
import { agencyPage, agencySource, rosterSource, type AgencyRecord, type McpData, type ResourceLink, type ToolDef } from "../types.ts";
import type { Source } from "../envelope.ts";
import { countyNext, defined, recentChangesNext, stateNext } from "./next.ts";
import { lastName, listedBy, listedSheriff } from "./search_agencies.ts";

export type GetAgencyArgs = { slug: string; detail?: "full" | "summary" | "documents" };

const SLUG = /^[a-z0-9-]+$/;

const SUMMARY_FIELDS = [
  "slug", "name", "state", "county", "county_fips", "agency_type", "models", "primary_model",
  "signed_date", "first_seen_date", "terminated_date", "status", "population", "ori", "moa_url",
  "moa_date_signed", "ice_field_office", "ice_signer_name", "ice_signer_title", "lea_signer_name", "moa_poc_name", "moa_poc_email", "moa_poc_phone", "moa_poc_address", "agreements", "roster_corrections",
] as const;

// Full detail leaves out the top-level population: it repeats lee.population (or agreement.population_policed), which say whose figure it is.
const FULL_FIELDS = [...SUMMARY_FIELDS.filter((f) => f !== "population"), "lat", "lng", "history", "lee", "agreement", "agreement_coverage", "notes", "contact_phone", "contact_address", "contact_email", "contact_website", "moa_addendum_date", "moa_addendum_signer"] as const;

type FieldSource = { fields: string[]; source: string };

// Whose claim each field is. One record mixes ICE's labels, the FBI's, a census
// crosswalk and our own matching; without this a reader cannot tell them apart.
export function fieldSources(a: AgencyRecord, record: Record<string, unknown>, data: McpData): FieldSource[] {
  const snapshot = data.provenance.roster.snapshot_date;
  const fromLee = Boolean(a.lee?.population);
  const corrections = a.roster_corrections ?? [];
  const corrected = new Set<string>(corrections.map((c) => c.field));
  const groups: FieldSource[] = [
    { fields: ["name", "state", "county", "agency_type", "models", "primary_model"].filter((f) => !corrected.has(f)), source: `ICE's roster, snapshot ${snapshot}: ICE's own labels, as ICE published them` },
    ...corrections.map((c) => ({ fields: [c.field], source: `287(g) Watch's correction. ICE's roster says ${c.ice ? `"${c.ice}"` : "nothing"}` })),
    { fields: ["signed_date"], source: "ICE's roster: the earliest SIGNED date ICE has listed for this agency. ICE does not say whose signature it marks" },
    { fields: ["first_seen_date", "terminated_date", "history", "status"], source: `287(g) Watch, from dated snapshots of ICE's roster${data.historyStart ? ` (the archive begins ${data.historyStart})` : ""}; dates are snapshot dates` },
    { fields: ["county_fips", "lat", "lng", "ori"], source: "287(g) Watch's match of the roster row to Census and FBI records" },
    { fields: ["population"], source: fromLee ? `FBI Law Enforcement Employees data, ${a.lee!.data_year}` : "ICPSR study 38771 (population_policed), used because the FBI reports none for this agency" },
    { fields: ["lee"], source: `FBI Law Enforcement Employees data${a.lee ? `, ${a.lee.data_year}` : ""}: the FBI's name, agency type and population for the agency` },
    { fields: ["agreement"], source: "ICPSR study 38771, as joined in the roster archive's agreements.csv (last published June 2026): that study's agency type, population and budget" },
    { fields: ["moa_date_signed", "ice_field_office", "ice_signer_name", "ice_signer_title", "lea_signer_name", "moa_addendum_date", "moa_addendum_signer", "agreements"], source: "The agreement PDF, read by text extraction; a blank means not extracted. agreements[].date_filename is the date in the PDF's file name" },
    { fields: ["moa_poc_name", "moa_poc_email", "moa_poc_phone", "moa_poc_address"], source: "The agreement PDF: the point of contact the agency named when it signed, with the email, phone and address printed there. Read by text extraction, so check them against the PDF; the person may have left since" },
    { fields: ["roster_corrections"], source: "287(g) Watch: what ICE's file says for each field we corrected" },
    { fields: ["contact_phone", "contact_address", "contact_email", "contact_website"], source: "287(g) Watch's match of the agency to public directories; check it before relying on it" },
    { fields: ["notes"], source: "287(g) Watch" },
  ];
  return groups.map((g) => ({ ...g, fields: g.fields.filter((f) => record[f] !== undefined && record[f] !== null) })).filter((g) => g.fields.length);
}

const pick = (a: Record<string, unknown>, keys: readonly string[]) =>
  Object.fromEntries(keys.filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));

export function resolveSlug(slug: string, data: { bySlug: Map<string, AgencyRecord>; redirects: Record<string, string>; active: AgencyRecord[] }): AgencyRecord {
  if (!SLUG.test(slug)) throw new ToolError("slug must be lowercase letters, digits and hyphens, e.g. collier-county-sheriffs-office-fl");
  const canonical = data.redirects[slug] ?? slug;
  const found = data.bySlug.get(canonical);
  if (found) return found;
  const near = nearestSlugs(slug, data.active);
  throw new ToolError(`No agency with slug ${slug}; it may not be on the roster. Closest slugs by spelling, which may be unrelated agencies: ${near.join(", ")}. To find an agency by name or place, call search_agencies with q and state.`);
}

export function documentSources(a: AgencyRecord, resolveMoaUrl: (u: string | undefined, m?: string | null) => string | undefined): Source[] {
  const out: Source[] = [];
  for (const g of a.agreements ?? []) {
    if (g.pdf_url) out.push({ title: `${a.name}: ${g.model ?? "287(g)"} memorandum of agreement${g.date_signed ? `, signed ${g.date_signed}` : ""}`, url: g.pdf_url, publisher: "ICE, via appelson/Tracking_287g" });
  }
  const resolved = resolveMoaUrl(a.moa_url, a.primary_model);
  if (resolved && !out.some((s) => s.url === resolved)) out.push({ title: `${a.name}: 287(g) agreement document(s)`, url: resolved, publisher: "ICE, via appelson/Tracking_287g" });
  return out;
}

export const getAgency: ToolDef<GetAgencyArgs, Record<string, unknown>> = {
  name: "get_agency",
  title: "Agency profile",
  description:
    "One agency's full 287(g) record by slug: roster fields, agreements and signers, the agreement's point of contact (moa_poc_name, with the contact details printed in the agreement), FBI and population figures, and its page. detail=summary or documents returns less. The point of contact's name dates from the signing. signed_date (ICE's roster), first_seen_date (first snapshot listing it) and the agreement's own dates can differ by weeks, and ICE, the FBI and ICPSR classify agencies differently; field_sources says whose claim each field is.",
  inputSchema: {
    type: "object",
    properties: {
      slug: { type: "string", description: "Agency slug, as in the site URL /agency/<slug> or a search result" },
      detail: { type: "string", enum: ["full", "summary", "documents"], description: "Default full" },
    },
    required: ["slug"],
    additionalProperties: false,
  },
  async run(args, data, ctx) {
    const a = resolveSlug(args.slug, data);
    const detail = args.detail ?? "full";
    const moa_url = data.resolveMoaUrl(a.moa_url, a.primary_model);
    const record = { ...a, moa_url } as Record<string, unknown>;
    const page = agencyPage(ctx, a.slug);
    const sources: Source[] = [agencySource(ctx, a), rosterSource(data.provenance), ...documentSources(a, data.resolveMoaUrl)];
    const notes: string[] = [];
    if (a.status !== "active") notes.push(`This agency is ${a.status}: ${a.status === "terminated" ? `it left the roster (terminated_date ${a.terminated_date})` : "it has been absent from one or two recent snapshots and is not yet counted as departed"}`);
    if (!a.agreements?.length && !moa_url) notes.push("No agreement document is on file for this agency");

    if (detail === "documents") {
      const links: ResourceLink[] = sources
        .filter((s) => s.url !== data.provenance.roster.url && s.url !== page)
        .map((s) => ({ type: "resource_link", uri: s.url, name: s.title, mimeType: s.url.endsWith(".pdf") ? "application/pdf" : "text/html" }));
      return {
        data: { slug: a.slug, name: a.name, state: a.state, page, moa_url, agreements: a.agreements ?? [] },
        as_of: { roster: data.provenance.roster.snapshot_date },
        sources,
        notes,
        links,
      };
    }

    for (const c of a.roster_corrections ?? []) {
      notes.push(`287(g) Watch corrected ${c.field}: ICE's roster says ${c.ice ? `"${c.ice}"` : "nothing"}, and this record says "${a[c.field]}". Give both if the difference matters`);
    }
    const poc = (a.agreements ?? []).find((g) => g.moa_poc_name) ?? (a.moa_poc_name ? { date_signed: a.moa_date_signed ?? null, date_filename: null } : undefined);
    if (poc) {
      const when = poc.date_signed ?? poc.date_filename ?? a.signed_date;
      notes.push(`moa_poc_name is the point of contact the agency named in its agreement${when ? ` (${when})` : ""}, with the email, phone and address printed there where they could be read. It is the best lead for who handles 287(g) there, and the one to give when someone asks who to call or where to send a records request, but the person may no longer be with the agency`);
    }
    if (!a.models.length) notes.push("ICE's roster names no model we recognize for this agency, so models is empty");
    if (!a.agency_type) notes.push("ICE's roster gave no agency type for this agency");
    if (a.county && !a.county_fips) {
      notes.push(
        a.agency_type === "State Agency"
          ? `ICE lists this state agency under "${a.county}". State agencies are not matched to a county here, so there is no county_fips and county searches skip it`
          : `ICE lists the county as "${a.county}", which matches no single county in the Census list for ${a.state}, so there is no county_fips and county searches skip this agency`,
      );
    }
    const agreements = a.agreements ?? [];
    if (agreements.some((g) => !g.date_signed || !g.lea_signer_name || !g.ice_signer_name)) {
      notes.push("Signers and signing dates are read from the agreement PDF by text extraction and are incomplete on this record; a blank means not extracted, not unsigned. Open the PDF to check");
    }
    if (detail === "full" && data.historyStart) {
      notes.push(
        a.first_seen_date === data.historyStart
          ? `history[] begins with the earliest archived roster snapshot (${data.historyStart}); this agency was already on the roster then, and anything earlier is not shown`
          : `history[] begins with the earliest archived roster snapshot (${data.historyStart}); an agreement that ended before then would not appear`,
      );
    }
    const fields = detail === "summary" ? SUMMARY_FIELDS : FULL_FIELDS;
    const picked = pick(record, fields);
    // A sheriff's office in a state whose list of sheriffs is read gets its sitting sheriff (#446).
    const directory = /sheriff/i.test(a.name) && a.county_fips && data.currentSheriffs ? await data.currentSheriffs() : null;
    const sitting = directory?.sheriffs.find((x) => x.county_fips === a.county_fips);
    if (sitting) {
      sources.push({ title: directory!.states[sitting.state]?.title ?? "State sheriffs' association directory", url: sitting.source_url, publisher: listedBy(directory!, sitting.state), retrieved: sitting.retrieved });
      notes.push(`listed_sheriff is the sheriff the ${listedBy(directory!, sitting.state)} lists for ${sitting.county}, as of ${sitting.retrieved} (the day 287(g) Watch read the list). Whenever you name this person, say whose list and as of when, and that it should be confirmed with the county or the sheriff's office (listed_sheriff.check). The agreement's signer may be an earlier sheriff`);
      const winner = data.elections ? ((await data.elections())?.counties[a.county_fips!]?.candidates?.candidates ?? []).find((x) => x.status === "winner" || x.status === "unopposed") : undefined;
      if (winner && lastName(winner.name) !== lastName(sitting.name)) notes.push(`The ${listedBy(directory!, sitting.state)} lists ${sitting.name}, but ${winner.name} won the 2026 sheriff election here. The directory may lag, or the winner may not have taken office yet: confirm with the county or the sheriff's office before naming either as the sitting sheriff`);
    }
    const withPdf = (a.agreements ?? []).filter((g) => g.pdf_url).length;
    const next = defined(
      withPdf && data.agreementText ? { tool: "get_agreement_text", args: { slug: a.slug }, why: `the text of ${withPdf === 1 ? "the agreement" : `the ${withPdf} agreements`} ${a.name} signed, by section` } : undefined,
      countyNext(data, a),
      stateNext(data, a.state),
      recentChangesNext(data, a.state),
    );
    return {
      data: { ...picked, ...(sitting ? { listed_sheriff: listedSheriff(directory!, sitting) } : {}), page, field_sources: fieldSources(a, picked, data) },
      as_of: { roster: data.provenance.roster.snapshot_date, ...(a.lee ? { fbi_lee: String(a.lee.data_year) } : {}) },
      sources: a.lee ? [...sources, { title: `FBI Law Enforcement Employees data, ${a.lee.data_year}`, url: "https://cde.ucr.cjis.gov/LATEST/webapp/#/pages/downloads", publisher: "FBI Criminal Justice Information Services" }] : sources,
      notes,
      next,
    };
  },
};
