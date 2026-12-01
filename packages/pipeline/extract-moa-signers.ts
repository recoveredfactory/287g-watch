#!/usr/bin/env tsx
/**
 * extract-moa-signers.ts
 *
 * Extracts structured signer data from EVERY agreement PDF an agency has on file
 * (one per model: JEM / TFM / WSO), using pdftotext (install poppler).
 *
 * Source of truth is data/moa_agreements.json (built by build-agreement-index.ts),
 * which unions PDFs across all ~83 incremental snapshots. An agency can hold
 * several agreements whose ICE signer / date / public-affairs POC diverge
 * (e.g. Autauga County SO), so we parse them all rather than a single pick.
 *
 * Extracted per agreement PDF:
 *   - ice_signer_name    — name typed under the ICE signature (right column)
 *   - ice_signer_title   — "Deputy Director", "Field Office Director", etc.
 *   - ice_field_office   — e.g. "New Orleans" (from Section VII POC line)
 *   - lea_signer_title   — "Sheriff", "Chief of Police", etc. (left column)
 *   - date_signed        — as written in the document, e.g. "9/22/2025"
 *   - lea_poc_name       — Appendix C public-affairs contact
 *   - lea_poc_email
 *   - lea_poc_phone
 *   - model              — JEM / TFM / WSO (from PDF filename)
 *
 * Output (data/moa_extracts.json): one entry per agency holding an `agreements[]`
 * array (every PDF) plus flat top-level fields copied from a chosen "primary"
 * agreement (JEM>TFM>WSO>first) so back-compat consumers keep working.
 *
 * Also writes each PDF's text to data/moa_text/<blob sha>.txt, which
 * build-moa-text.ts publishes for the MCP server.
 *
 * Runs incrementally: already-processed agencies are skipped unless --force,
 * they were parsed by an older PARSER_VERSION, or a PDF's text file is missing.
 *
 * Usage:
 *   pnpm -F pipeline extract:moa-signers
 *   pnpm -F pipeline extract:moa-signers -- --force          # reprocess all
 *   pnpm -F pipeline extract:moa-signers -- --retry          # retry errors / empties
 *   pnpm -F pipeline extract:moa-signers -- --limit 50       # first N agencies
 *
 * Prereq:
 *   pnpm -F pipeline build:agreement-index   (writes data/moa_agreements.json)
 *
 * Env:
 *   GITHUB_TOKEN / GH_TOKEN   GitHub token (raises rate limit 60→5000/hr; needed
 *                             for the authenticated blob downloads)
 */

import { execFileSync } from "node:child_process";
import { writeFileSync, readFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MOA_AGREEMENTS_PATH = resolve(__dirname, "data/moa_agreements.json");
const OUT_PATH = resolve(__dirname, "data/moa_extracts.json");
// The text pdftotext read from each PDF, one file per blob SHA. Kept beside the
// extracts (gitignored, cached in CI with them) so build-moa-text.ts can publish
// it; before this the text was parsed for signers and thrown away.
const TEXT_DIR = resolve(__dirname, "data/moa_text");
const textPath = (sha: string) => resolve(TEXT_DIR, `${sha}.txt`);

const GH_TOKEN = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
const ghHeaders: Record<string, string> = {
  "User-Agent": "287g-explorer-pipeline",
  ...(GH_TOKEN ? { Authorization: `Bearer ${GH_TOKEN}` } : {}),
};
if (!GH_TOKEN) {
  console.warn("⚠  No GH_TOKEN — unauthenticated API (60 req/hr). Set GH_TOKEN for faster runs.\n");
}

const args = process.argv.slice(2);
const FORCE = args.includes("--force");
// CI restores the extracts from cache every run and only parses new agencies, so a
// parser fix never reaches records already on file. Bump this to re-parse them.
// 2: signature columns split per line (#321)
const PARSER_VERSION = 2;
const limitArg = args.indexOf("--limit");
const LIMIT = limitArg >= 0 ? parseInt(args[limitArg + 1], 10) : Infinity;

// ── Types ─────────────────────────────────────────────────────────────────────

// One agency's entry in moa_agreements.json (built by build-agreement-index.ts).
type IndexedAgreement = {
  model: string | null;        // JEM | TFM | WSO | null
  pdf_url: string;             // GitHub blob URL (display)
  sha: string;                 // blob SHA (download via the blobs API)
  snapshot: string;
  date_filename: string | null;
  filename: string;
};

// Fields parsed out of a single PDF.
type ParsedFields = {
  ice_signer_name: string | null;
  ice_signer_title: string | null;
  ice_field_office: string | null;
  lea_signer_name: string | null;   // present in old template; usually null in new (image sig)
  lea_signer_title: string | null;
  date_signed: string | null;
  lea_poc_name: string | null;
  lea_poc_email: string | null;
  lea_poc_phone: string | null;
  lea_poc_address: string | null;   // street + city/state/zip from Appendix C
  addendum_date: string | null;     // date of embedded addendum (if any)
  addendum_signer: string | null;   // ICE official who signed the addendum
};

// One extracted agreement = its index metadata + parsed fields (+ any per-PDF error).
type AgreementExtract = IndexedAgreement & ParsedFields & { error?: string };

// One agency = every agreement on file, plus flat fields copied from the chosen
// "primary" agreement (JEM>TFM>WSO>first) for back-compat with ingest §7b.
type MoaExtract = ParsedFields & {
  agency_key: string;          // "AL|autauga county sheriffs office"
  pdf_url: string;             // primary agreement's PDF (display)
  model: string | null;        // primary agreement's model
  agreements: AgreementExtract[];
  extracted_at: string;
  parser_version?: number;
  error?: string;              // agency-level error (e.g. no agreements on file)
};

// ── Helpers ───────────────────────────────────────────────────────────────────

// Primary-agreement preference (back-compat with the old single-pick behavior).
const MODEL_PRIORITY = ["JEM", "TFM", "WSO"];

// Download a PDF by its blob SHA. The authenticated git-blobs API draws on the
// token's 5000 req/hr budget and is NOT subject to raw.githubusercontent.com's
// burst throttling (which blocks the IP after a handful of concurrent downloads).
async function downloadPdf(sha: string, dest: string): Promise<void> {
  const url = `https://api.github.com/repos/appelson/Tracking_287g/git/blobs/${sha}`;
  const headers = { ...ghHeaders, Accept: "application/vnd.github.raw" };

  const MAX_ATTEMPTS = 3;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      // 30s deadline (covers connect + body) so one stalled download can't
      // wedge the worker; AbortSignal aborts the response stream too.
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status} fetching ${url}`);
      const buf = await r.arrayBuffer();
      writeFileSync(dest, Buffer.from(buf));
      return;
    } catch (e: any) {
      // Don't retry real HTTP status errors (404 etc.) — only timeouts/network.
      const isHttp = typeof e?.message === "string" && e.message.startsWith("HTTP ");
      if (isHttp || attempt === MAX_ATTEMPTS) throw e;
    }
  }
}

function pdfToText(pdfPath: string): string {
  try {
    return execFileSync("pdftotext", ["-layout", pdfPath, "-"], {
      encoding: "utf8",
      timeout: 30_000,
    });
  } catch {
    return "";
  }
}

function emptyParsedFields(): ParsedFields {
  return {
    ice_signer_name: null, ice_signer_title: null, ice_field_office: null,
    lea_signer_name: null, lea_signer_title: null, date_signed: null,
    lea_poc_name: null, lea_poc_email: null, lea_poc_phone: null, lea_poc_address: null,
    addendum_date: null, addendum_signer: null,
  };
}

// Choose the primary agreement for back-compat flat fields: JEM > TFM > WSO,
// else the first successfully-parsed agreement, else the first overall.
function pickPrimary(agreements: AgreementExtract[]): AgreementExtract | null {
  for (const model of MODEL_PRIORITY) {
    const match = agreements.find((a) => a.model === model && !a.error);
    if (match) return match;
  }
  return agreements.find((a) => !a.error) ?? agreements[0] ?? null;
}

// ── Parsers ───────────────────────────────────────────────────────────────────
//
// Three template families are in the wild:
//
//   JEM NEW (June 2025+): "For ICE:" in Sec VII, typed "Name: {name}" in right
//     column, numeric dates, ICE title "Deputy Director".
//
//   JEM OLD (pre-June 2025): "ForDHS:" / "For DHS:" in Sec VII, ICE name appears
//     as a right-indented standalone line above a blank "Name:" field, spelled-
//     out or numeric dates, ICE title "Acting Director" or "Field Office Director".
//
//   TFM (Task Force Model, 2025): Sec VII is "NOMINATION OF PERSONNEL" — no FOD
//     POC line at all. Field office only mentioned in the OPLA paragraph:
//     "OPLA field location at Miami Field Office". Sig block has no typed ICE name.
//     Appendix C contact appears on the SAME LINE as "For the LEA:" (or "For LEA:").
//
// We try all patterns for each field and return the first hit.

// US state abbreviations + full names — used to validate a parsed "City, State"
// so we don't mistake template prose ("OPLA, through") for a field-office city.
const US_STATES = new Set([
  "AL","AK","AZ","AR","CA","CO","CT","DE","FL","GA","HI","ID","IL","IN","IA","KS","KY","LA","ME","MD",
  "MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ","NM","NY","NC","ND","OH","OK","OR","PA","RI","SC",
  "SD","TN","TX","UT","VT","VA","WA","WV","WI","WY","DC",
  "Alabama","Alaska","Arizona","Arkansas","California","Colorado","Connecticut","Delaware","Florida",
  "Georgia","Hawaii","Idaho","Illinois","Indiana","Iowa","Kansas","Kentucky","Louisiana","Maine",
  "Maryland","Massachusetts","Michigan","Minnesota","Mississippi","Missouri","Montana","Nebraska",
  "Nevada","Ohio","Oklahoma","Oregon","Pennsylvania","Tennessee","Texas","Utah","Vermont","Virginia",
  "Washington","Wisconsin","Wyoming",
]);

const ICE_TITLE_RE = /Title:\s*[-– \t]*(Acting\s*Director|Deputy\s*Director|Field\s*Office\s*Director|Assistant\s*Director)/i;
// Matches "First Last", "First M. Last", "First Middle Last" — at least two words,
// each starting uppercase. Does NOT require a third word after a middle initial.
const FULL_NAME_RE = /[A-Z][a-zA-Z'-]+(?: +[A-Z](?:\.[a-zA-Z'-]*|[a-zA-Z'-]+))+/;

// A "Name:" label, tolerating OCR'd "Nam e·"/"Name;" and blank-line underscores,
// followed by a typed name. Space runs are capped at 20: in the corpus a name sits
// ≤13 spaces past its own label, and an empty "Name: ______" is ≥28 from the other
// party's unlabeled name across the column gap.
const SIG_BLANK = `[ \\t]{0,20}(?:[-–_]+(?:[ \\t]{1,20}[-–_]+)*[ \\t]{0,20})?`;
const SIG_NAME_RE = new RegExp(`Nam ?e\\s*[:·;]${SIG_BLANK}(${FULL_NAME_RE.source})`);

// pdftotext -layout sets the LEA (left) and ICE (right) signature columns side by
// side, so one line can carry both parties' fields:
//   "Nam e· Keith A. Conley                        Name: Madison Sheahan"
// The right column starts at the first label past column 30; a line with no label
// there belongs to the side its indent puts it on. Matching the whole line let an
// unparseable LEA name fall through to ICE's. #321
const SIG_LABEL_RE = /\b(?:Nam ?e|Title|Date|Signature)\s*[:·;]/g;
function sigColumns(line: string): { left: string; right: string } {
  const split =
    [...line.matchAll(SIG_LABEL_RE)].find((m) => m.index! >= 30)?.index ??
    (/^\s{30,}/.test(line) ? 0 : line.length);
  return { left: line.slice(0, split), right: line.slice(split) };
}

// Field office city. Multiple sources:
//
// 1. Section VII POC (JEM template): "For ICE: New Orleans Field Office Director"
//    or "For DHS: New Orleans, Field Office Director" (comma variant)
// 2. OPLA paragraph (TFM template): "OPLA field location at Miami Field Office"
// 3. Termination notice clause (all templates): "written notice to the … Field Office"
//    — too generic, skip
function parseFieldOffice(text: string): string | null {
  // Pattern 1: Sec VII FOD line — allow optional comma/punctuation before "Field"
  const m1 = text.match(/For\s*(?:ICE|DHS):\s*([A-Za-z][A-Za-z ]+?)[,\s]*Field\s*Office\s*Director/i);
  if (m1) return m1[1].trim();

  // Pattern 2: OPLA location paragraph (TFM)
  const m2 = text.match(/OPLA[^.]*?field\s+location\s+at\s+([A-Za-z][A-Za-z ]+?)\s*Field\s*Office/i);
  if (m2) return m2[1].trim();

  // Pattern 3: "local ICE {City} Field Office" — sometimes in body text
  const m3 = text.match(/local\s+ICE\s+([A-Za-z][A-Za-z ]+?)\s+Field\s+Office\b(?!\s+Director)/i);
  if (m3 && m3[1].toLowerCase() !== "the") return m3[1].trim();

  // Pattern 4: TFM fill-in "…OPLA field location at <City, State>". The blank is
  // usually empty, OCR garbage, or the default "OPLA-DCLD-TortClaims@ice.dhs.gov";
  // only accept a genuine "City, State" (validated against US_STATES) and reject
  // the default email text. City can wrap to the next line in -layout output, so
  // scan a 180-char window. Conservative by design — precision over recall.
  const fl = text.search(/field\s+location\s+at\b/i);
  if (fl >= 0) {
    const region = text.slice(fl, fl + 180)
      .replace(/field\s+location\s+at\b/i, " ")
      .replace(/_/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const cm = region.match(/\b([A-Z][a-zA-Z.]+(?:\s+[A-Z][a-zA-Z.]+){0,3}),\s*([A-Z]{2}|[A-Z][a-z]{3,})\b/);
    if (cm && US_STATES.has(cm[2])) {
      const city = cm[1].replace(/\s+/g, " ").trim();
      // Reject address fragments: when the blank holds a street address (e.g. the
      // ICE HQ "…12th St SW, Washington, DC"), the city capture is junk. Street
      // suffixes / directionals signal an address. "St"/"Saint" leading the city
      // (St Petersburg, St Louis) is fine — only reject a TRAILING "… St".
      const hasStreetWord = /\b(?:Ave|Avenue|Blvd|Boulevard|Rd|Road|Dr|Drive|Lane|Court|Suite|Ste|Floor|NW|NE|SW|SE|Street)\b/i.test(city);
      const hasTrailingSt = /\w+\s+St\b/i.test(city);
      const isDefault = /@|TortClaims|DCLD|ice\.dhs|OPLA-/i.test(region.slice(0, cm.index));
      if (!hasStreetWord && !hasTrailingSt && !isDefault) {
        return `${city}, ${cm[2]}`;
      }
    }
  }

  return null;
}

// ICE signer name. Two layouts (see template note above).
function parseIceName(text: string): string | null {
  // Locate the ICE title (most reliable anchor) and work outward from it.
  const titleIdx = text.search(ICE_TITLE_RE);
  if (titleIdx < 0) return null;

  // Scan back for a right-column "Name:" label followed by a name — new template:
  //   "                                          Name: Madison Sheahan"
  // Use a 1200-char window so the sig page isn't missed when there are many
  // blank lines or table-border dashes between Name: and Title: in the layout.
  const before = text.slice(Math.max(0, titleIdx - 1200), titleIdx);
  const lines = before.split("\n");
  for (const line of lines) {
    const m = sigColumns(line).right.match(SIG_NAME_RE);
    if (m) return m[1].trim();
  }

  // Old template: ICE name is a right-indented standalone line (≥30 leading spaces)
  // that appears between "Signature:" and the "Name:" blank and ICE title.
  //   "                                                   Todd M. Lyons"
  //   "                                         Name:"
  for (let i = lines.length - 1; i >= 0; i--) {
    const leading = lines[i].match(/^(\s+)/)?.[1]?.length ?? 0;
    if (leading < 30) continue;
    const trimmed = lines[i].trim();
    if (FULL_NAME_RE.test(trimmed) && /^[A-Z]/.test(trimmed) && trimmed.split(/\s+/).length >= 2) {
      return trimmed;
    }
  }

  return null;
}

// ICE signer title from right column.
function parseIceTitle(text: string): string | null {
  const m = text.match(ICE_TITLE_RE);
  return m ? m[1].replace(/\s+/g, " ").trim() : null;
}

// LEA signer name — left column "Name: {name}" (present in old template;
// in new template the LEA signature is usually an image and returns null).
function parseLeaName(text: string): string | null {
  // The LEA "Name:" comes before the first "Title: Sheriff/Chief…" in the
  // signature block. We search for the signature section only.
  const sigIdx = text.search(/For the LEA:\s*\n[\s\S]{0,50}For ICE:/m);
  const chunk = sigIdx >= 0 ? text.slice(sigIdx, sigIdx + 1200) : text;

  for (const line of chunk.split("\n")) {
    const m = sigColumns(line).left.match(SIG_NAME_RE);
    if (m) return m[1].trim();
  }
  return null;
}

// LEA signer title from left column.
function parseLeaTitle(text: string): string | null {
  const m = text.match(/Title:\s+(Sheriff|Chief of Police|Police Chief|Chief|Director|Superintendent|Commissioner|Captain)\b(?!\s+Director)/i);
  return m ? m[1].trim() : null;
}

// Date signed — right column of signature block.
// Formats: "9/22/2025", "02/10/2026", "2/10/26", "March 17, 2025"
// A signing date can't be in the future or predate the 287(g) program (1996). An
// implausible one means the parser grabbed the wrong line — an expiration or
// revision date, or a stray "02/28/2028" — not the signature. Null is unparseable-
// but-matched: keep it (the regex already vouched for the shape). #229
function isPlausibleSignDate(raw: string | null): boolean {
  if (!raw) return true;
  const d = new Date(raw);
  if (isNaN(d.getTime())) return true;
  const y = d.getUTCFullYear();
  return y >= 1996 && d.getTime() <= Date.now() + 86_400_000;
}

function parseDateSigned(text: string): string | null {
  // The signature block contains "Signature:" labels (unique to that section).
  // Walk backwards from the last "Signature:" to find "For the LEA:" above it.
  const sigLabelIdx = text.lastIndexOf("Signature:");
  const sigBlockStart = sigLabelIdx >= 0
    ? text.lastIndexOf("For the LEA:", sigLabelIdx)
    : text.lastIndexOf("For the LEA:");
  const sigStart = sigBlockStart >= 0 ? sigBlockStart : -1;
  const chunk = sigStart >= 0 ? text.slice(sigStart, sigStart + 1000) : text;

  const candidates = [
    // Numeric preceded by "Date:" label: "9/22/2025"
    chunk.match(/Date:\s*[-–~\s]*(\d{1,2}\/\d{1,2}\/\d{2,4})/)?.[1],
    // Spelled-out preceded by "Date:" label: "March 17, 2025"
    chunk.match(/Date:\s*[-–~\s]*([A-Z][a-z]+ \d{1,2},?\s*\d{2,4})/)?.[1]?.trim(),
    // Standalone date on its own line (new template: date appears on left-column
    // line before the right-column "Date:" label line, e.g. "9/22/2025" alone).
    // Restrict to first 600 chars of sig block to avoid footer "Revised" dates.
    chunk.slice(0, 600).match(/^\s*(\d{1,2}\/\d{1,2}\/(?:20\d{2}|\d{2}))\s*$/m)?.[1],
  ];
  // First candidate in precedence order that is a plausible signing date. Skipping
  // an implausible match lets a later pattern still recover the real date.
  for (const c of candidates) if (c && isPlausibleSignDate(c)) return c;
  return null;
}

// Appendix C: LEA POC block. Three layouts:
//   JEM new:  name on next line after "For the LEA:" (separate line)
//   JEM old:  "Chief Deputy Tom Allen 334-361-2500" (name+phone on one line)
//   TFM:      "For the LEA:        Sean Scheller" (name on SAME line as label)
//             "For LEA:            Sheriff Boyd" (no "the")
function parseLeaPoc(text: string): { lea_poc_name: string | null; lea_poc_email: string | null; lea_poc_phone: string | null; lea_poc_address: string | null } {
  const idx = text.search(/APPENDIX\s*C/);
  if (idx < 0) return { lea_poc_name: null, lea_poc_email: null, lea_poc_phone: null, lea_poc_address: null };
  const chunk = text.slice(idx, idx + 1200);

  // Match "For [the] LEA:" with optional "the" (TFM drops "the")
  const leaIdx = chunk.search(/For (?:the )?LEA:/i);
  if (leaIdx < 0) return { lea_poc_name: null, lea_poc_email: null, lea_poc_phone: null, lea_poc_address: null };

  // Check if there's a name on the SAME line (TFM pattern):
  //   "For the LEA:        Sean Scheller"
  //   "For LEA:            Sheriff Marty Boyd"  ← strip title prefix
  const leaLine = chunk.slice(leaIdx).split("\n")[0];
  const sameLineMatch = leaLine.match(/For (?:the )?LEA:\s+(.+?)\s*$/i);
  let inlineContact: string | null = null;
  if (sameLineMatch) {
    let candidate = sameLineMatch[1].trim();
    // Skip pure role lines like "Sheriff - Walton County SO" or "Public Affairs Officer"
    if (/ - /.test(candidate) || /County|Office|Dept|Police\b|Public Affairs/.test(candidate)) {
      candidate = "";
    }
    // Strip title prefixes that precede the actual name: "Sheriff Marty Boyd" → "Marty Boyd"
    candidate = candidate.replace(/^(?:Sheriff|Chief Deputy|Chief|Deputy|Major|Captain|Lt\.?|Lieutenant|Col\.?|Commander)\s+/i, "");
    if (FULL_NAME_RE.test(candidate) && candidate.split(/\s+/).length >= 2) {
      inlineContact = candidate;
    }
  }

  // Slice after the label to the "For ICE:" boundary
  const leaLabelLen = chunk.slice(leaIdx).match(/^For (?:the )?LEA:/i)![0].length;
  const iceIdx = chunk.indexOf("For ICE:", leaIdx + leaLabelLen);
  const after = chunk.slice(leaIdx + leaLabelLen, iceIdx > 0 ? iceIdx : undefined);

  let name: string | null = inlineContact;
  let phone: string | null = null;

  if (!name) {
    // Name from next lines: first Title-Case line that isn't numeric/address.
    const nameLines = after
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && /^[A-Z][a-z]/.test(l) && !/^\d/.test(l) && l.length > 4);

    if (nameLines[0]) {
      const phoneInLine = nameLines[0].match(/\s+\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}.*/);
      if (phoneInLine) {
        phone = phoneInLine[0].trim();
        name = nameLines[0].slice(0, phoneInLine.index!).trim();
      } else {
        name = nameLines[0];
      }
    }
  }

  const emailM = after.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-z]{2,}/);
  if (!phone) {
    const phoneM = after.match(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/);
    if (phoneM) phone = phoneM[0];
  }

  // Address: lines between name and phone/email that look like a street address.
  // Typical format: "162 West Fourth Street\nPrattville, Alabama 36067"
  // Collect lines after the name line, stopping at phone/email/For ICE.
  const afterLines = after.split("\n").map((l) => l.trim()).filter(Boolean);
  const nameLineIdx = name ? afterLines.findIndex((l) => l.includes(name!.split(" ")[0])) : -1;
  let address: string | null = null;
  if (nameLineIdx >= 0) {
    const addrLines: string[] = [];
    for (const l of afterLines.slice(nameLineIdx + 1)) {
      if (/^\d{3}[-.\s]\d{3}|@|For (the )?ICE:|For (the )?LEA:/i.test(l)) break;
      // Street: starts with a house number, or looks like "City, State(abbr or full) ZIP"
      if (
        /^\d+\s+[A-Za-z]/.test(l) ||            // "162 West Fourth Street"
        /,\s*[A-Z]{2}\s+\d{5}/.test(l) ||       // "Prattville, AL 36067"
        /,\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s+\d{5}/.test(l)  // "Prattville, Alabama 36067"
      ) {
        addrLines.push(l);
      }
      if (addrLines.length >= 2) break; // street + city/state/zip is enough
    }
    if (addrLines.length > 0) address = addrLines.join(", ");
  }

  return {
    lea_poc_name: name,
    lea_poc_email: emailM ? emailM[0] : null,
    lea_poc_phone: phone,
    lea_poc_address: address,
  };
}

// Addendum: some PDFs embed a modification agreement after the main text.
// Extract the addendum's effective date and ICE signer.
function parseAddendum(text: string): { addendum_date: string | null; addendum_signer: string | null } {
  const idx = text.search(/ADDENDUM\s+TO\s+(?:MODIFY\s+)?MEMORANDUM/i);
  if (idx < 0) return { addendum_date: null, addendum_signer: null };

  const chunk = text.slice(idx, idx + 2000);

  // Date: look for a standalone date or "Date:" label in the addendum sig block
  const sigIdx = chunk.lastIndexOf("For the LEA:");
  const sigChunk = sigIdx >= 0 ? chunk.slice(sigIdx) : chunk.slice(-600);

  let addendum_date: string | null = null;
  const dm = sigChunk.match(/Date:\s*[-–~\s]*(\d{1,2}\/\d{1,2}\/\d{2,4})/i)
    ?? sigChunk.match(/Date:\s*[-–~\s]*([A-Z][a-z]+ \d{1,2},?\s*\d{2,4})/i)
    ?? sigChunk.match(/^\s*(\d{1,2}\/\d{1,2}\/(?:20\d{2}|\d{2}))\s*$/m);
  if (dm) addendum_date = dm[1].trim();

  // ICE signer: look for the same patterns as the main sig block
  let addendum_signer: string | null = null;
  const titleMatch = sigChunk.search(ICE_TITLE_RE);
  if (titleMatch >= 0) {
    const before = sigChunk.slice(Math.max(0, titleMatch - 600), titleMatch);
    const m1 = before.match(/^ {30,}Name:\s*[-– \t]*([A-Z][a-zA-Z'-]+(?: +[A-Z](?:\.[a-zA-Z'-]*|[a-zA-Z'-]+))+)\s*$/m);
    if (m1) {
      addendum_signer = m1[1].trim();
    } else {
      for (const line of before.split("\n").reverse()) {
        const lead = line.match(/^(\s+)/)?.[1]?.length ?? 0;
        if (lead < 30) continue;
        const t = line.trim();
        if (FULL_NAME_RE.test(t) && t[0] === t[0].toUpperCase() && t.split(/\s+/).length >= 2) {
          addendum_signer = t;
          break;
        }
      }
    }
  }

  // Fallback: typed name near ICE org affiliation ("C. M. Cronen" above
  // "Assistant Director, Enforcement…U.S. Immigration and Customs Enforcement").
  // Use the LAST occurrence — the first is in the addendum preamble, the last
  // is in the signature block where the actual signer name appears.
  if (!addendum_signer) {
    const iceOrgMatches = [...chunk.matchAll(/U\.S\.\s*Immigration\s+and\s+Customs\s+Enforcement/gi)];
    const iceOrgIdx = iceOrgMatches.length > 0 ? iceOrgMatches[iceOrgMatches.length - 1].index! : -1;
    if (iceOrgIdx >= 0) {
      const nearby = chunk.slice(Math.max(0, iceOrgIdx - 400), iceOrgIdx);
      // Typed name: short line (≤40 chars), Title Case, not "For the LEA/ICE/DHS"
      const nameLines = nearby.split("\n").reverse();
      for (const l of nameLines) {
        const t = l.trim();
        if (!t || t.length > 50 || /^For\s|^Date|^By\s|^All\s|^The\s/i.test(t)) continue;
        // Allow "C. M. Cronen" style (initial + period is OK)
        if (/^[A-Z]\.?\s+[A-Z]/.test(t) && t.split(/\s+/).length >= 2) {
          addendum_signer = t;
          break;
        }
      }
    }
  }

  // Digital signature metadata: "Digitally signed by FIRSTNAME LASTNAME"
  if (!addendum_signer) {
    const digM = chunk.match(/Digitally\s+signed\s+by\s+([A-Z][A-Z\s.'-]{3,40})/i);
    if (digM) addendum_signer = digM[1].trim().replace(/\s+/g, " ");
  }

  return { addendum_date, addendum_signer };
}

// Labels and fragments that look like names but aren't
const SIGNER_BLOCKLIST = /^(?:For\s*ICE|For\s*the\s*LEA|Department of Homeland|U\.S\. Immigration|Name|Title|Signature)\b/i;
// Bare job titles that sometimes land in the name slot (no personal name).
const SIGNER_TITLE_RE = /^(?:Acting\s+|Deputy\s+|Assistant\s+|Field\s+Office\s+)?(?:Director|Chief(?:\s+of\s+Police)?|Sheriff|Officer)$/i;

// Sanitize a raw signer-name capture: strip digital-signature stamps, dates, and
// OCR punctuation, collapse whitespace, dedupe repeated tokens, and reject
// anything that isn't a plausible "First [M.] Last" personal name. The signature
// page often renders a stamp / date / column-gap right after the typed name, so
// cut at the first such artifact rather than trusting the whole captured string.
function cleanSignerName(raw: string | null): string | null {
  if (!raw) return null;
  let s = raw;
  // Cut at the first artifact: a "signed"/"Date:" stamp, any digit, a column gap
  // (3+ spaces), or signature punctuation (: \ ~ @).
  const cut = s.search(/\bsigned\b|\bdate\s*:|\d|[:\\~@]| {3,}/i);
  if (cut >= 0) s = s.slice(0, cut);
  // Drop leading/trailing non-name characters and collapse internal whitespace.
  s = s.replace(/^[^A-Za-z]+/, "").replace(/[^A-Za-z.]+$/, "").replace(/\s+/g, " ").trim();
  if (!s) return null;
  // Dedupe consecutive repeated tokens: "Noah Noah" → "Noah", "LYONS LYONS" → "LYONS".
  const toks = s.split(" ").filter((t, i, a) => i === 0 || t.toLowerCase() !== a[i - 1].toLowerCase());
  s = toks.join(" ");
  // Reject labels / bare titles / single tokens / a trailing lone initial.
  if (SIGNER_BLOCKLIST.test(s) || SIGNER_TITLE_RE.test(s)) return null;
  if (toks.length < 2) return null;
  if (/^[A-Za-z]\.?$/.test(toks[toks.length - 1])) return null;
  return s;
}

function parseMoa(text: string): ParsedFields {
  return {
    ice_signer_name: cleanSignerName(parseIceName(text)),
    ice_signer_title: parseIceTitle(text),
    ice_field_office: parseFieldOffice(text),
    lea_signer_name: cleanSignerName(parseLeaName(text)),
    lea_signer_title: parseLeaTitle(text),
    date_signed: parseDateSigned(text),
    ...parseLeaPoc(text),
    ...parseAddendum(text),
  };
}

// ── Main ──────────────────────────────────────────────────────────────────────

if (!existsSync(MOA_AGREEMENTS_PATH)) {
  console.error(`moa_agreements.json not found at ${MOA_AGREEMENTS_PATH}`);
  console.error("Run: pnpm -F pipeline build:agreement-index");
  process.exit(1);
}

const moaAgreements: Record<string, IndexedAgreement[]> = JSON.parse(
  readFileSync(MOA_AGREEMENTS_PATH, "utf8"),
);

// Load existing extracts (incremental mode)
const existing: Record<string, MoaExtract> = existsSync(OUT_PATH)
  ? JSON.parse(readFileSync(OUT_PATH, "utf8"))
  : {};

// The incremental cache skips already-extracted agencies, so the parseDateSigned
// guard alone would never revisit a bad date already on file (e.g. the cached
// "02/28/2028"). Re-validate on load and null implausible signing dates, top-level
// and per-agreement; the end-of-run write persists the correction. #229
for (const v of Object.values(existing)) {
  if (!isPlausibleSignDate(v.date_signed)) v.date_signed = null;
  for (const a of v.agreements ?? []) {
    if (!isPlausibleSignDate(a.date_signed)) a.date_signed = null;
  }
}

const entries = Object.entries(moaAgreements).filter(([, ags]) => ags.length > 0);
// --force: reprocess all | default: skip successfully-extracted entries
// --retry: reprocess only past errors + entries still missing key fields
const RETRY = args.includes("--retry");
function needsRetry(v: MoaExtract | undefined): boolean {
  if (!v || v.error) return true; // errors always retry
  // Retry if any agreement failed to parse, or the primary has no useful fields.
  if (v.agreements?.some((a) => a.error)) return true;
  return !v.ice_field_office && !v.ice_signer_name && !v.lea_poc_name;
}
// An agency extracted before the text was kept, or whose index gained a PDF, is
// read again. A PDF that failed to parse has no text and is not retried for it.
function lacksText(key: string, ags: IndexedAgreement[]): boolean {
  const failed = new Set((existing[key]?.agreements ?? []).filter((a) => a.error).map((a) => a.sha));
  return ags.some((a) => !failed.has(a.sha) && !existsSync(textPath(a.sha)));
}
mkdirSync(TEXT_DIR, { recursive: true });
const toProcess = FORCE
  ? entries
  : RETRY
  ? entries.filter(([key]) => needsRetry(existing[key]))
  : entries.filter(([key, ags]) => !existing[key] || existing[key].error || existing[key].parser_version !== PARSER_VERSION || lacksText(key, ags));

const totalPdfs = entries.reduce((n, [, ags]) => n + ags.length, 0);
console.log(
  `${entries.length} agencies / ${totalPdfs} agreements | ` +
    `${toProcess.length} agencies to process (${Object.keys(existing).length} already done)`,
);

const CONCURRENCY = 6;
const work = toProcess.slice(0, isFinite(LIMIT) ? LIMIT : undefined);
let done = 0, agencyErrors = 0, pdfErrors = 0, pdfTotal = 0;
let cursor = 0;

// Extract one PDF: download by SHA → pdftotext → parse. Errors are captured on
// the agreement (so one bad PDF doesn't sink the agency's other agreements).
async function extractAgreement(ag: IndexedAgreement, tmpPdf: string): Promise<AgreementExtract> {
  const out: AgreementExtract = { ...ag, ...emptyParsedFields() };
  try {
    await downloadPdf(ag.sha, tmpPdf);
    const text = pdfToText(tmpPdf);
    if (!text.trim()) throw new Error("pdftotext returned empty text");
    writeFileSync(textPath(ag.sha), text);
    Object.assign(out, parseMoa(text));
  } catch (e: any) {
    out.error = e.message ?? String(e);
  }
  return out;
}

async function processAgency(agencyKey: string, ags: IndexedAgreement[], tmpPdf: string): Promise<MoaExtract> {
  const agreements: AgreementExtract[] = [];
  for (const ag of ags) {
    agreements.push(await extractAgreement(ag, tmpPdf));
  }
  const primary = pickPrimary(agreements);
  // Copy the primary's parsed fields up to the top level for back-compat. Strip
  // the index/error keys so only ParsedFields remain.
  let flat = emptyParsedFields();
  if (primary) {
    const { model: _m, pdf_url: _p, sha: _s, snapshot: _sn, date_filename: _d, filename: _f, error: _e, ...primaryFields } =
      primary;
    flat = primaryFields;
  }

  const extract: MoaExtract = {
    agency_key: agencyKey,
    pdf_url: primary?.pdf_url ?? "",
    model: primary?.model ?? null,
    ...flat,
    agreements,
    extracted_at: new Date().toISOString(),
    parser_version: PARSER_VERSION,
  };
  // Agency-level error only when every agreement failed (nothing usable extracted).
  if (agreements.length > 0 && agreements.every((a) => a.error)) {
    extract.error = agreements[0].error;
  }
  return extract;
}

// Worker pool: each worker pulls the next agency off a shared cursor and uses
// its own temp file so concurrent downloads never clobber one another.
async function worker(slot: number): Promise<void> {
  const tmpPdf = resolve(tmpdir(), `moa_extract_tmp_${slot}.pdf`);
  while (true) {
    const i = cursor++;            // synchronous claim — no interleaving here
    if (i >= work.length) return;
    const [agencyKey, ags] = work[i];

    const prev = existing[agencyKey];
    const extract = await processAgency(agencyKey, ags, tmpPdf);

    // A re-parse must not trade a good record for a failed download. Keep the old
    // one — still on the old PARSER_VERSION, so the next run retries it. Nor may a
    // failure replace a failure: a file that never parses (Ashford PD, AL, re-saved
    // upstream daily with new bytes) would otherwise rewrite its record, and with it
    // agency_index.json, on every run (#487). It is still retried every run.
    const keptPrev = !!prev && extract.agreements.some((a) => a.error) && (!prev.error || !!extract.error);
    if (!keptPrev) existing[agencyKey] = extract;
    done++;
    pdfTotal += extract.agreements.length;
    pdfErrors += extract.agreements.filter((a) => a.error).length;
    if (extract.error) agencyErrors++;

    const ok = extract.agreements.filter((a) => !a.error).length;
    const models = extract.agreements.map((a) => a.model ?? "?").join("/");
    const status = keptPrev
      ? `kept previous — ${extract.agreements.find((a) => a.error)!.error}`
      : extract.error
      ? `✗ ${extract.error}`
      : `✓ ${ok}/${extract.agreements.length} PDF [${models}] — ${extract.ice_field_office ?? "?"} FOD / ${extract.ice_signer_name ?? "?"}`;
    process.stdout.write(`[${done}/${work.length}] ${agencyKey} … ${status}\n`);

    // Write periodically to preserve progress
    if (done % 25 === 0) {
      writeFileSync(OUT_PATH, JSON.stringify(existing, null, 2));
    }
  }
}

await Promise.all(
  Array.from({ length: Math.min(CONCURRENCY, work.length) }, (_, s) => worker(s)),
);

mkdirSync(resolve(__dirname, "data"), { recursive: true });
writeFileSync(OUT_PATH, JSON.stringify(existing, null, 2));

console.log(
  `\nDone. ${done} agencies / ${pdfTotal} PDFs processed, ` +
    `${agencyErrors} agency errors, ${pdfErrors} PDF errors → ${OUT_PATH}`,
);

// An ICE official in the local-signer slot means the parser crossed signature
// columns, and the agency page would print that official as the agency's own
// signer. Fail rather than publish a misattributed name. #321
const normSigner = (n: string) => n.toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
const iceSignerAgencies = new Map<string, Set<string>>();
for (const [key, v] of Object.entries(existing)) {
  for (const a of v.agreements ?? []) {
    if (!a.ice_signer_name) continue;
    const n = normSigner(a.ice_signer_name);
    iceSignerAgencies.set(n, (iceSignerAgencies.get(n) ?? new Set()).add(key));
  }
}
const iceSigners = new Set([...iceSignerAgencies].filter(([, ks]) => ks.size >= 5).map(([n]) => n));
const crossed = [...new Set(Object.entries(existing).flatMap(([key, v]) =>
  [v, ...(v.agreements ?? [])]
    .filter((a) => a.lea_signer_name && iceSigners.has(normSigner(a.lea_signer_name)))
    .map((a) => `${key}: ${a.lea_signer_name}`),
))];
if (crossed.length) {
  console.error(`\n✗ ${crossed.length} LEA signer(s) are ICE officials — columns crossed:`);
  for (const c of crossed) console.error(`  ${c}`);
  process.exit(1);
}
