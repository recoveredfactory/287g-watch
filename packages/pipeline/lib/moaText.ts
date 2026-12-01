// Turns pdftotext's reading of one agreement PDF into sections of paragraphs,
// for publication (build-moa-text.ts). The PDFs are ICE's scans with an OCR text
// layer, laid out in columns, so this is a best reading: headings are found by
// their numbering and page furniture (footers, page numbers, hidden characters)
// is dropped. The words are exactly what pdftotext read: nothing is corrected,
// masked or left out.

// page is where the section starts; paragraph_pages gives the PDF page of each paragraph.
export type MoaSection = { id: string; heading: string; page: number; paragraphs: string[]; paragraph_pages: number[] };

export type MoaText = {
  pages: number;
  chars: number;
  // text: the agreement reads through. partial: fragments, or a noisy scan. none: a scan with no usable text layer.
  quality: "text" | "partial" | "none";
  // The "Revised mm/dd/yyyy" date in the page footer: which version of ICE's template this is.
  template_revised?: string;
  sections: MoaSection[];
};

const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50 };
function romanValue(s: string): number {
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const v = ROMAN[s[i]];
    total += v < (ROMAN[s[i + 1]] ?? 0) ? -v : v;
  }
  return total;
}

// OCR reads a capital I as l or 1 ("VIIl."), and spaces a heading's letters ("APPE NDIX A").
const SECTION_RE = /^\s*([IVXLl1]{1,7})\s?[.,]\s+(\S.*?)\s*$/;
const APPENDIX_RE = /^\s*A ?P ?P ?E ?N ?D ?I ?X\s*([A-H])\s*$/;
// The footer's date, as OCR leaves it: "08/19/2025", "02/ 12/2025", "08/1912025", "02il 212025".
const FOOTER_RE = /Revised\s+(\d[\dOoIilSs\/ .]{3,13})\s*$/;
const CLEAN_DATE_RE = /^(\d{1,2}) ?\/ ?(\d{1,2}) ?\/ ?(\d{4})$/;
// The rest of a footer line is the agency's name, as a title, and often a page number.
const isFooterName = (s: string) => /\s{2,}\d{1,2}\s*$/.test(s) || s.trim().split(/\s+/).every((w) => /^[A-Z0-9(&'"]/.test(w));
const BULLET_RE = /^\s*[•◦▪●■]\s/;
const MAX_PARAGRAPH = 1800;
// A heading is short and set in capitals; OCR may break a word but not its case.
function isHeading(title: string): boolean {
  const letters = title.replace(/[^A-Za-z]/g, "");
  if (letters.length < 4 || title.length > 80) return false;
  return letters.replace(/[^A-Z]/g, "").length / letters.length >= 0.85;
}

const squeeze = (s: string) => s.replace(/\s+/g, " ").trim();
// Zero-width and control characters some scans carry as a hidden layer.
const strip = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f\u200b-\u200f\u2028-\u202f\u2060-\u2064\ufeff]/g, "");

// Share of the words that are everyday English. A scan whose text layer is
// noise scores near zero; a clean agreement scores about 0.4.
const COMMON = new Set("the of and to in a that for is this by with be or as not will shall on at any under are from an agreement ice lea personnel moa law enforcement immigration".split(" "));
function readability(sections: MoaSection[]): number | null {
  const words = sections.flatMap((s) => s.paragraphs).join(" ").toLowerCase().match(/[a-z']+|\S+/g) ?? [];
  return words.length < 50 ? null : words.filter((w) => COMMON.has(w)).length / words.length;
}

function splitLong(p: string): string[] {
  if (p.length <= MAX_PARAGRAPH) return [p];
  const out: string[] = [];
  let rest = p;
  while (rest.length > MAX_PARAGRAPH) {
    const cut = rest.lastIndexOf(". ", MAX_PARAGRAPH);
    const at = cut > MAX_PARAGRAPH / 3 ? cut + 1 : rest.lastIndexOf(" ", MAX_PARAGRAPH);
    out.push(rest.slice(0, at > 0 ? at : MAX_PARAGRAPH).trim());
    rest = rest.slice(at > 0 ? at : MAX_PARAGRAPH).trim();
  }
  if (rest) out.push(rest);
  return out;
}

export function parseMoaText(raw: string): MoaText {
  const pages = raw.split("\f");
  if (pages.length > 1 && !pages[pages.length - 1].trim()) pages.pop();
  const sections: MoaSection[] = [];
  let current: MoaSection = { id: "preamble", heading: "Opening", page: 1, paragraphs: [], paragraph_pages: [] };
  // The page the paragraph being gathered began on.
  let bufferPage = 1;
  const push = (text: string, page: number) => {
    for (const piece of splitLong(text)) {
      current.paragraphs.push(piece);
      current.paragraph_pages.push(page);
    }
  };
  let buffer: string[] = [];
  let lastNumeral = 0;
  let inAppendix = false;
  const seenAppendix = new Set<string>();
  let template_revised: string | undefined;

  const flush = () => {
    const text = squeeze(buffer.join(" "));
    buffer = [];
    if (text) push(text, bufferPage);
  };
  const open = (id: string, heading: string, page: number) => {
    flush();
    if (current.paragraphs.length) sections.push(current);
    current = { id, heading, page, paragraphs: [], paragraph_pages: [] };
  };

  pages.forEach((pageText, i) => {
    const page = i + 1;
    const lines = pageText.split(/\r?\n/).map(strip);
    for (let n = 0; n < lines.length; n++) {
      let line = lines[n];
      const footer = line.match(FOOTER_RE);
      if (footer) {
        const date = footer[1].trim().match(CLEAN_DATE_RE);
        if (date) template_revised ??= `${date[1].padStart(2, "0")}/${date[2].padStart(2, "0")}/${date[3]}`;
        // Some scans set the footer on the same line as the last words of the page; those words stay.
        const before = line.slice(0, footer.index);
        if (!/[A-Za-z]/.test(before) || isFooterName(before)) {
          flush();
          continue;
        }
        line = before;
      }
      // Nothing to read: a blank line, a rule, a lone page number.
      if (!/[A-Za-z0-9]/.test(line) || /^\s*\d{1,2}\s*$/.test(line)) {
        flush();
        continue;
      }
      const appendix = line.match(APPENDIX_RE);
      if (appendix && !seenAppendix.has(appendix[1])) {
        seenAppendix.add(appendix[1]);
        inAppendix = true;
        // The appendix's title is the next line of capitals.
        let title = "";
        let t = n + 1;
        while (t < lines.length && !/[A-Za-z0-9]/.test(lines[t])) t++;
        if (t < lines.length && isHeading(squeeze(lines[t]))) {
          title = squeeze(lines[t]);
          n = t;
        }
        open(`appendix-${appendix[1].toLowerCase()}`, `APPENDIX ${appendix[1]}${title ? `: ${title}` : ""}`, page);
        continue;
      }
      const section = !inAppendix ? line.match(SECTION_RE) : null;
      if (section && /[IVXL]/.test(section[1]) && isHeading(section[2])) {
        const numeral = section[1].replace(/[l1]/g, "I");
        const value = romanValue(numeral);
        // In order, allowing for one heading the OCR lost.
        if (value > lastNumeral && value <= lastNumeral + 2) {
          lastNumeral = value;
          open(numeral, `${numeral}. ${squeeze(section[2])}`, page);
          continue;
        }
      }
      if (BULLET_RE.test(line)) flush();
      if (!buffer.length) bufferPage = page;
      buffer.push(line);
    }
    flush();
  });
  flush();
  if (current.paragraphs.length) sections.push(current);
  if (sections.length === 1 && sections[0].id === "preamble") sections[0] = { ...sections[0], id: "document", heading: "Whole document" };

  const chars = sections.reduce((sum, s) => sum + s.paragraphs.reduce((x, p) => x + p.length, 0), 0);
  const numbered = sections.filter((s) => /^[IVXL]+$/.test(s.id)).length;
  const readable = readability(sections);
  const quality = chars < 400 || (readable !== null && readable < 0.25) ? "none" : numbered < 5 || chars < 8000 || (readable !== null && readable < 0.33) ? "partial" : "text";
  return { pages: pages.length, chars, quality, ...(template_revised ? { template_revised } : {}), sections };
}
