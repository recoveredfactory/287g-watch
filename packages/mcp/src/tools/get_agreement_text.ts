import { clampLimit, page, ToolError, type Source } from "../envelope.ts";
import { fold } from "../sanitize.ts";
import { agencyPage, agencySource, type Agreement, type AgreementText, type FetchedAgreementText, type ToolDef } from "../types.ts";
import { resolveSlug } from "./get_agency.ts";
import { MODEL_ALIASES } from "./search_agencies.ts";
import { defined, type Next } from "./next.ts";

export type AgreementTextArgs = { slug: string; model?: string; section?: string; search?: string; limit?: number; cursor?: string };

type Outline = { id: string; heading: string; page: number; paragraphs: number; chars: number };

export type AgreementSummary = {
  model?: string;
  pdf_url: string;
  date_signed?: string;
  pages?: number;
  // read: the text reads through. partial: fragments or a noisy scan. none: no usable text; open the PDF.
  text: "read" | "partial" | "none";
  template_revised?: string;
  sections?: Outline[];
};

// matched: how many of the search words the paragraph has, when there was more than one.
export type Passage = { model?: string; section: string; page: number; matched?: number; text: string };

export type AgreementTextResult = {
  slug: string;
  name: string;
  state: string;
  page: string;
  agreements: AgreementSummary[];
  // Heading of each section the passages come from.
  headings?: Record<string, string>;
  passages?: Passage[];
};

// The models as the pipeline's PDF index abbreviates them.
const SHORT: Record<string, string> = { JEM: "Jail Enforcement Model", TFM: "Task Force Model", WSO: "Warrant Service Officer" };
const size = (s: { paragraphs: string[] }) => s.paragraphs.reduce((n, p) => n + p.length, 0);
const QUALITY: Record<AgreementText["quality"], AgreementSummary["text"]> = { text: "read", partial: "partial", none: "none" };
// What people most often open an agreement for, matched on ICE's section headings.
const KEY_SECTIONS: [RegExp, string][] = [
  [/AUTHORIZED FUNCTIONS|RESPONSIBILITIES/, "what the agreement lets the agency's officers do"],
  [/TERMINATION/, "how long the agreement runs and how either side ends it"],
  [/COSTS|EXPENDITURES/, "who pays for what"],
  [/COMPLAINT/, "how a complaint against an officer is filed and handled"],
  [/POINTS? ?OF ?CONTACT/, "who the agency and ICE named as contacts when it was signed"],
];

export const getAgreementText: ToolDef<AgreementTextArgs, AgreementTextResult> = {
  name: "get_agreement_text",
  title: "Read an agency's 287(g) agreement",
  description:
    "The text of an agency's signed 287(g) agreement, read from the PDF. With only slug it returns each agreement's outline: sections, headings and pages. Pass section (an id such as V, a heading word such as termination, or all) to read it, or search (several words in one call: training costs complaints) to find where it speaks to something. It answers what an agreement says, allows or requires, with the page number and a link to the PDF. The notes say how reliable the reading is.",
  inputSchema: {
    type: "object",
    properties: {
      slug: { type: "string", description: "Agency slug, as in the site URL /agency/<slug> or a search result" },
      model: { type: "string", description: "JEM, TFM or WSO when the agency holds several. Default all" },
      section: { type: "string", description: "A section id from the outline (I, V, appendix-a), a word or phrase from its heading (termination), or all for the whole agreement" },
      search: { type: "string", description: "Words to find; paragraphs with more of them come first. The scan misreads words, so try a second spelling before concluding the agreement is silent" },
      limit: { type: "integer", minimum: 1, description: "Page size, default 40, at most 120" },
      cursor: { type: "string", description: "next_cursor from the last page" },
    },
    required: ["slug"],
    additionalProperties: false,
  },
  async run(args, data, ctx) {
    const a = resolveSlug(args.slug, data);
    const notes: string[] = [];
    const limit = clampLimit(args.limit, 40, 120, notes);
    const wanted = args.model ? MODEL_ALIASES[fold(args.model)] : undefined;
    if (args.model && !wanted) throw new ToolError("model must be Jail Enforcement Model, Task Force Model or Warrant Service Officer");
    const pageUrl = agencyPage(ctx, a.slug);
    const base = { slug: a.slug, name: a.name, state: a.state, page: pageUrl };
    const as_of: Record<string, string> = { roster: data.provenance.roster.snapshot_date };
    const textAsOf = data.provenance.datasets.agreement_text?.as_of;
    if (textAsOf) as_of.agreement_text = textAsOf;

    const onFile = (a.agreements ?? []).filter((g): g is Agreement & { pdf_url: string } => !!g.pdf_url);
    const held = wanted ? onFile.filter((g) => g.model === wanted) : onFile;
    const sources: Source[] = [agencySource(ctx, a)];
    const pdfTitle = (g: Agreement) => `${a.name}: ${g.model ?? "287(g)"} memorandum of agreement${g.date_signed ? `, signed ${g.date_signed}` : ""} (PDF)`;
    for (const g of held) sources.push({ title: pdfTitle(g), url: g.pdf_url, publisher: "ICE, via appelson/Tracking_287g" });

    if (!held.length) {
      const fallback = data.resolveMoaUrl(a.moa_url, a.primary_model);
      if (fallback && !wanted) sources.push({ title: `${a.name}: 287(g) agreement document(s)`, url: fallback, publisher: "ICE, via appelson/Tracking_287g" });
      notes.push(
        wanted && onFile.length
          ? `${a.name} has no ${wanted} agreement on file; it holds ${onFile.map((g) => g.model ?? "an agreement with no model given").join(" and ")}`
          : fallback
            ? "This agency's agreement is on file as a PDF only: no text was extracted from it. The link is in sources"
            : "No agreement document is on file for this agency",
      );
      return { data: { ...base, agreements: [] }, as_of, sources, notes, next: [{ tool: "get_agency", args: { slug: a.slug }, why: `${a.name}'s roster record, signers and dates` }] };
    }
    if (!data.agreementText) {
      notes.push("Agreement text is not part of this build of the data; the PDFs are linked in sources");
      return { data: { ...base, agreements: held.map((g) => ({ model: g.model ?? undefined, pdf_url: g.pdf_url, date_signed: g.date_signed ?? undefined, text: "none" as const })) }, as_of, sources, notes };
    }

    const fetched = await Promise.all(held.map((g) => data.agreementText!(g.pdf_url)));
    const several = held.length > 1;
    // The roster names the model for most agreements; for the rest the PDF index or the file name does ("287gJEM_CollierCoFL...").
    const label = (g: Agreement, t: AgreementText | undefined) => g.model ?? SHORT[t?.model ?? ""] ?? SHORT[(g.pdf_url ?? "").split("/").pop()?.match(/JEM|TFM|WSO/)?.[0] ?? ""];
    const summaries: AgreementSummary[] = held.map((g, i) => {
      const t = fetched[i]?.text;
      return {
        model: label(g, t),
        pdf_url: g.pdf_url,
        date_signed: g.date_signed ?? undefined,
        pages: t?.pages,
        text: t ? QUALITY[t.quality] : "none",
        template_revised: t?.template_revised,
      };
    });
    const datasets: Record<string, { file: string; as_of: string | null; sha256: string }> = {};
    fetched.forEach((f, i) => {
      if (f) datasets[i === 0 ? "agreement_text" : `agreement_text_${i + 1}`] = { file: f.file, as_of: f.text.snapshot_date, sha256: f.sha256 };
    });
    const readable = fetched.map((f, i) => ({ f, g: held[i] })).filter((x): x is { f: FetchedAgreementText; g: Agreement & { pdf_url: string } } => !!x.f && x.f.text.quality !== "none");
    const unread = summaries.filter((s) => s.text === "none");
    if (unread.length) notes.push(`${unread.length === summaries.length ? "The PDF" : `${unread.length} of the ${summaries.length} PDFs`} ${unread.length === 1 ? "is a scan" : "are scans"} with no usable text layer${unread.length < summaries.length ? ` (${unread.map((s) => s.model ?? "no model given").join(", ")})` : ""}; nothing could be read from ${unread.length === 1 ? "it" : "them"}, so open the PDF`);
    if (summaries.some((s) => s.text === "partial")) notes.push("text: partial means only fragments of the PDF could be read, or the scan is noisy; sections may be missing or out of order");
    notes.push("This is a machine reading of ICE's scanned PDF: words are misread, hand-filled blanks and signatures are often missing or out of place, and a heading can be missed. Quote the PDF for exact wording; page is the PDF page to check");
    notes.push("Most of the text is ICE's standard template for the model, the same in every agency's copy; template_revised is the template's revision date from the page footer. What is particular to this agency is the names, dates and filled-in blanks. This server cannot yet say which passages differ from the template");

    const reading = args.section !== undefined || args.search !== undefined;
    if (!reading) {
      for (const [i, s] of summaries.entries()) {
        const t = fetched[i]?.text;
        if (t && t.quality !== "none") s.sections = t.sections.map((x) => ({ id: x.id, heading: x.heading, page: x.page, paragraphs: x.paragraphs.length, chars: size(x) }));
      }
      const first = readable[0];
      const next: Next[] = first
        ? defined(
            ...KEY_SECTIONS.map(([re, why]) => {
              // The longest match: "XV. COMPLAINT PROCEDURES" is two lines that point at Appendix B.
              const hit = first.f.text.sections.filter((x) => re.test(x.heading.toUpperCase())).sort((x, y) => size(y) - size(x))[0];
              return hit ? { tool: "get_agreement_text", args: { slug: a.slug, ...(several ? { model: label(first.g, first.f.text) } : {}), section: hit.id }, why: `${hit.heading} (page ${hit.page}): ${why}` } : undefined;
            }),
          )
        : [];
      next.push({ tool: "get_agency", args: { slug: a.slug }, why: `${a.name}'s roster record, with the signers and dates read from ${several ? "these agreements" : "this agreement"}` });
      notes.unshift(`${summaries.length} ${summaries.length === 1 ? "agreement" : "agreements"} on file for ${a.name}; ${readable.length} with text. Pass section or search to read`);
      return { data: { ...base, agreements: summaries }, as_of, sources, notes, next, datasets };
    }

    const words = args.search !== undefined ? fold(String(args.search)).split(" ").filter((w) => w.length > 1) : [];
    if (args.search !== undefined && !words.length) throw new ToolError("search needs at least one word of two letters or more");
    const want = args.section !== undefined ? String(args.section).trim() : undefined;
    if (want === "") throw new ToolError("section must be a section id, a word from a heading, or all");
    const headings: Record<string, string> = {};
    const passages: Passage[] = [];
    let matchedSection = false;
    for (const { f, g } of readable) {
      const model = several ? label(g, f.text) : undefined;
      const sections = f.text.sections.filter((s) => {
        if (!want || fold(want) === "all") return true;
        return s.id.toLowerCase() === want.toLowerCase() || (fold(want).length > 2 && fold(s.heading).includes(fold(want)));
      });
      // An id is exact: "V" must not also pull in every heading that contains a v.
      const exact = want ? sections.filter((s) => s.id.toLowerCase() === want.toLowerCase()) : [];
      for (const s of exact.length ? exact : sections) {
        matchedSection = true;
        s.paragraphs.forEach((p, i) => {
          let matched: number | undefined;
          if (words.length) {
            const folded = fold(p);
            matched = words.filter((w) => folded.includes(w)).length;
            if (!matched) return;
          }
          headings[s.id] = s.heading;
          passages.push({ ...(model ? { model } : {}), section: s.id, page: s.paragraph_pages?.[i] ?? s.page, ...(words.length > 1 ? { matched } : {}), text: p });
        });
      }
    }
    // The paragraphs with the most of the words first; within a tie, the agreement's own order.
    const all = passages.filter((p) => (p.matched ?? 1) === Math.max(words.length, 1)).length;
    if (words.length > 1) passages.sort((x, y) => (y.matched ?? 0) - (x.matched ?? 0));
    if (!readable.length) {
      return { data: { ...base, agreements: summaries }, as_of, sources, notes, datasets };
    }
    if (want && !matchedSection) {
      const outline = readable[0].f.text.sections.map((s) => `${s.id} (${s.heading})`).join("; ");
      throw new ToolError(`No section "${want}" in ${a.name}'s agreement. Its sections: ${outline}`);
    }
    const { rows, next_cursor } = page(passages, limit, args.cursor, args as Record<string, unknown>, data.provenance.built);
    const shown = Object.fromEntries(Object.entries(headings).filter(([id]) => rows.some((r) => r.section === id)));
    notes.unshift(
      words.length
        ? `${words.length === 1 ? `${passages.length} ${passages.length === 1 ? "paragraph has" : "paragraphs have"} the word "${words[0]}"` : `${passages.length} ${passages.length === 1 ? "paragraph has" : "paragraphs have"} at least one of: ${words.join(", ")}; ${all} ${all === 1 ? "has" : "have"} all of them, and those come first`}${want && fold(want) !== "all" ? ` in section ${want}` : ""}; ${rows.length} on this page${passages.length ? "" : ". OCR misreads words, so a miss is not proof the agreement is silent: try another word, or read the section"}`
        : `${passages.length} paragraphs; ${rows.length} on this page`,
    );
    return {
      data: { ...base, agreements: summaries, headings: shown, passages: rows },
      as_of,
      sources,
      notes,
      next: defined(
        words.length || (want && fold(want) !== "all") ? { tool: "get_agreement_text", args: { slug: a.slug }, why: `the outline of ${several ? "each agreement" : "the agreement"}: ${readable[0].f.text.sections.length} sections over ${readable[0].f.text.pages} pages` } : undefined,
        { tool: "get_agency", args: { slug: a.slug }, why: `${a.name}'s roster record, with signers and dates` },
      ),
      total: passages.length,
      next_cursor,
      datasets,
    };
  },
};
