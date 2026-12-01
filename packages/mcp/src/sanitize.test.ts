import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanString, fold, htmlToText, sanitize } from "./sanitize.ts";

test("an agency's contact details and its agreement's point of contact are returned as they are (#462)", () => {
  const record = { name: "A", contact_phone: "555", contact_address: "1 Main", contact_email: "a@b", moa_poc_name: "Jane", agreements: [{ moa_poc_email: "j@b" }] };
  const out = sanitize(record) as Record<string, unknown>;
  assert.deepEqual([out.contact_phone, out.contact_address, out.contact_email, out.moa_poc_name], ["555", "1 Main", "a@b", "Jane"]);
  assert.equal((out.agreements as Record<string, unknown>[])[0].moa_poc_email, "j@b");
});

test("strings lose tags and control characters and are capped", () => {
  assert.equal(cleanString("Hi <b>there</b>\u0007 \n friend"), "Hi there friend");
  assert.equal(cleanString("x".repeat(600)).length, 500);
  const long = sanitize({ text: "y".repeat(3000), name: "y".repeat(3000) }) as { text: string; name: string };
  assert.equal(long.text.length, 2000);
  assert.equal(long.name.length, 500);
});

test("htmlToText keeps the words and lifts the links out", () => {
  const { text, links } = htmlToText('<p>Florida <b>expanded</b> 287(g), per <a href="https://x.test/a?b=1&amp;c=2">one report</a>.</p><p>Second.</p>');
  assert.equal(text, "Florida expanded 287(g), per one report.\nSecond.");
  assert.deepEqual(links, [{ url: "https://x.test/a?b=1&c=2", text: "one report" }]);
});

test("fold matches accents and punctuation loosely", () => {
  assert.equal(fold("Doña Ana"), fold("dona ana"));
  assert.equal(fold("Miami-Dade"), "miami dade");
  assert.equal(fold("Sheriff's Office"), "sheriff s office");
});
