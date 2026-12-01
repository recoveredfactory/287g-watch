import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMoaText } from "./moaText.ts";

const body = (n: number) => Array.from({ length: n }, () => "The LEA and ICE agree that this agreement shall be read as the law of the land for the personnel of the LEA.").join("\n");
const SAMPLE = [
  "                 MEMORANDUM OF AGREEMENT",
  "",
  "  This Memorandum of Agreement (MOA) is between ICE and the",
  "  Houston Police Department.",
  "",
  "I.     PURPOSE",
  "",
  body(20),
  "",
  "II.    AUTHORITY",
  "",
  body(20),
  "Houston Police Department          2          Revised 08/19/2025",
  "\fIII.   POLICY",
  "",
  "  The security policies are                        Revised 08/ 19/2025",
  "",
  body(20),
  "",
  "  V. The LEA agrees to it as described there.",
  "",
  "IV.    TRAINING AND ASSIGNMENTS",
  "",
  body(20),
  "",
  "V.     DESIGNATION OF AUTHORIZED FUNCTIONS",
  "",
  "  • The power to serve warrants.",
  "  • The power to detain.",
  "",
  "                  APPENDIX A",
  "",
  "              POINTS OFCONTACT",
  "",
  "  For ICE:      Enforcement and Removal Operations",
  "                Washington DC",
  "",
  "  For the LEA:  Houston Police Department",
  "                Chief Brad Evans",
  "                601 S. Grand Ave.",
  "                417-555-0100",
  "\f                  APPENDIXB",
  "",
  "            COMPLAINT PROCEDURE",
  "",
  "  Complaints go to the Joint Intake Center at 1-877-246-8253 or Jointintake@cbp.dhs.gov, or to",
  "  jane.doe@ice.dhs.gov at (202) 555-0101.",
].join("\n");

test("an agreement is split at its numbered headings and appendices, with page numbers", () => {
  const t = parseMoaText(SAMPLE);
  assert.deepEqual(t.sections.map((s) => [s.id, s.heading, s.page]), [
    ["preamble", "Opening", 1],
    ["I", "I. PURPOSE", 1],
    ["II", "II. AUTHORITY", 1],
    ["III", "III. POLICY", 2],
    ["IV", "IV. TRAINING AND ASSIGNMENTS", 2],
    ["V", "V. DESIGNATION OF AUTHORIZED FUNCTIONS", 2],
    ["appendix-a", "APPENDIX A: POINTS OFCONTACT", 2],
    ["appendix-b", "APPENDIX B: COMPLAINT PROCEDURE", 3],
  ]);
  assert.equal(t.pages, 3);
  assert.equal(t.quality, "text");
  assert.equal(t.template_revised, "08/19/2025");
  assert.equal(t.sections[0].paragraphs[1], "This Memorandum of Agreement (MOA) is between ICE and the Houston Police Department.");
  assert.deepEqual(t.sections[5].paragraphs, ["• The power to serve warrants.", "• The power to detain."]);
  assert.equal(t.sections[3].paragraphs[0], "The security policies are");
  // A numbered clause in sentence case is not a heading.
  assert.ok(t.sections[3].paragraphs.includes("V. The LEA agrees to it as described there."));
  assert.equal(JSON.stringify(t).includes("Revised 08/19/2025\""), false);
});

test("the words are exactly what was read from the PDF: contact blocks, emails and phone numbers included", () => {
  const wire = JSON.stringify(parseMoaText(SAMPLE));
  for (const kept of ["For the LEA: Houston Police Department Chief Brad Evans 601 S. Grand Ave. 417-555-0100", "1-877-246-8253 or Jointintake@cbp.dhs.gov", "jane.doe@ice.dhs.gov at (202) 555-0101"]) assert.ok(wire.includes(kept), kept);
});

test("OCR's spaced headings and a numeral read as l are still read as headings", () => {
  const t = parseMoaText(
    [
      "I.   PURPOSE", "", body(12), "", "Il.  AUTHORITY", "", body(12), "", "III. POLICY", "", body(12), "", "IV.  TRAINING", "", body(12), "", "V.   FUNCTIONS", "", body(12),
      "\fVl.  POINTS OF CONTACT",
      "",
      "For the Las Vegas Metropolitan Police Dept:",
      "",
      "Public Information Office",
      "400 S Martin L King Blvd",
      "",
      "For ICE:",
      "Public Affairs Office",
      "\f        APPE NDIX A",
      "STANDARD OPERATING PROCEDURES (SOP)",
      "The purpose of this appendix is to set procedures.",
    ].join("\n"),
  );
  assert.deepEqual(t.sections.map((s) => [s.id, s.page]), [["I", 1], ["II", 1], ["III", 1], ["IV", 1], ["V", 1], ["VI", 2], ["appendix-a", 3]]);
  assert.deepEqual(t.sections[5].paragraphs, ["For the Las Vegas Metropolitan Police Dept:", "Public Information Office 400 S Martin L King Blvd", "For ICE: Public Affairs Office"]);
  assert.equal(t.sections[6].heading, "APPENDIX A: STANDARD OPERATING PROCEDURES (SOP)");
  // Each paragraph carries the page it is on, not the page its section began on.
  const long = parseMoaText(["I.   PURPOSE", "", "First page.", "\fSecond page.", "\fThird page."].join("\n"));
  assert.deepEqual(long.sections[0].paragraph_pages, [1, 2, 3]);
});

test("a scan with no text layer, or with noise for one, is marked unreadable", () => {
  assert.equal(parseMoaText("\f\f   12  \f").quality, "none");
  assert.equal(parseMoaText(Array.from({ length: 80 }, () => "j(O*WjLOZj@WjLOZjALZ*L(*(jZOjW9!HGjLOZj$* %S*!Z*j!LfjS@79ZWj").join("\n")).quality, "none");
  const fragment = parseMoaText("ICE shall provide the LEA with a reasonable opportunity to respond to the alleged misconduct.\n".repeat(8));
  assert.equal(fragment.quality, "partial");
  assert.deepEqual(fragment.sections.map((s) => s.id), ["document"]);
});
