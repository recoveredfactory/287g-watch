#!/usr/bin/env tsx
/**
 * Publishes the text of every agreement PDF for the MCP server (#381):
 * static/data/dist/moa_text/<sha1 of the PDF's URL>.json, one file per
 * agreement, split into sections of paragraphs with every word as pdftotext
 * read it (lib/moaText.ts), plus moa_text/index.json, the small manifest
 * provenance.json lists. A reader finds an agreement's file by hashing the
 * pdf_url on its roster record, so no index of 2,000 URLs has to be loaded.
 *
 * Reads data/moa_agreements.json (the PDF index) and data/moa_text/<blob sha>.txt
 * (written by extract-moa-signers.ts). Both the text cache and this output are
 * gitignored. Run by packages/web/scripts/copy-static-data.mjs when the text
 * cache exists; a build without it ships no agreement text and says so.
 *
 *   pnpm -F pipeline build:moa-text
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseMoaText } from "./lib/moaText";

const __dirname = dirname(fileURLToPath(import.meta.url));
const INDEX_PATH = resolve(__dirname, "data/moa_agreements.json");
const TEXT_DIR = resolve(__dirname, "data/moa_text");
const OUT_DIR = resolve(__dirname, "../web/static/data/dist/moa_text");

type IndexedAgreement = { model: string | null; pdf_url: string; sha: string; snapshot: string; filename: string };

export const textFileFor = (pdfUrl: string) => `${createHash("sha1").update(pdfUrl).digest("hex")}.json`;

const index: Record<string, IndexedAgreement[]> = JSON.parse(readFileSync(INDEX_PATH, "utf8"));
mkdirSync(OUT_DIR, { recursive: true });

const quality = { text: 0, partial: 0, none: 0 };
let published = 0;
let missing = 0;
let newest = "";
for (const ag of Object.values(index).flat()) {
  const src = resolve(TEXT_DIR, `${ag.sha}.txt`);
  if (!existsSync(src)) {
    missing++;
    continue;
  }
  const parsed = parseMoaText(readFileSync(src, "utf8"));
  quality[parsed.quality]++;
  // "agreements_20261110_211308": the day the archive captured this PDF.
  const captured = ag.snapshot.match(/_(\d{4})(\d{2})(\d{2})_/);
  const snapshot_date = captured ? `${captured[1]}-${captured[2]}-${captured[3]}` : null;
  if (snapshot_date && snapshot_date > newest) newest = snapshot_date;
  writeFileSync(resolve(OUT_DIR, textFileFor(ag.pdf_url)), JSON.stringify({ pdf_url: ag.pdf_url, pdf_sha: ag.sha, model: ag.model, snapshot_date, ...parsed }) + "\n");
  published++;
}
if (!published) throw new Error("build-moa-text: no agreement text found in data/moa_text; run extract:moa-signers first");

// No run date in here: the file's hash should move only when the text does.
writeFileSync(
  resolve(OUT_DIR, "index.json"),
  JSON.stringify({ as_of: newest || null, agreements: published, quality, file_for: "moa_text/<sha1 hex of the agreement's pdf_url>.json" }, null, 2) + "\n",
);
console.log(`moa-text: ${published} agreements published (${quality.text} read through, ${quality.partial} partial, ${quality.none} no text layer)${missing ? `; ${missing} PDFs have no text on file` : ""} → ${OUT_DIR}`);
