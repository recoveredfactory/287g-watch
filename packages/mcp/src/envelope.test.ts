import assert from "node:assert/strict";
import { test } from "node:test";
import { clampLimit, compact, decodeCursor, encodeCursor, page, ToolError } from "./envelope.ts";

test("compact strips null, undefined and empty containers at every depth", () => {
  const out = compact({ a: null, b: undefined, c: [], d: {}, e: { f: null, g: [null, 1] }, h: 0, i: "", j: false });
  assert.deepEqual(out, { e: { g: [1] }, h: 0, i: "", j: false });
});

test("cursor round-trips and is bound to the arguments that issued it", () => {
  const args = { q: "sheriff", state: "FL", limit: 2 };
  const c = encodeCursor(2, { ...args, cursor: "ignored" }, "b1");
  assert.equal(decodeCursor(c, args, 10, "b1"), 2);
  assert.throws(() => decodeCursor(c, args, 10, "b2"), /earlier data build/);
  assert.throws(() => decodeCursor(c, { ...args, state: "TX" }, 10, "b1"), ToolError);
  assert.throws(() => decodeCursor("not-base64-json", args, 10, "b1"), ToolError);
  assert.throws(() => decodeCursor(encodeCursor(11, args, "b1"), args, 10, "b1"), ToolError);
});

test("page issues a next_cursor only when rows remain", () => {
  const items = [1, 2, 3, 4, 5];
  const first = page(items, 2, undefined, { k: 1 }, "b1");
  assert.deepEqual(first.rows, [1, 2]);
  assert.ok(first.next_cursor);
  const second = page(items, 2, first.next_cursor, { k: 1 }, "b1");
  assert.deepEqual(second.rows, [3, 4]);
  const third = page(items, 2, second.next_cursor, { k: 1 }, "b1");
  assert.deepEqual(third.rows, [5]);
  assert.equal(third.next_cursor, undefined);
});

test("clampLimit keeps the default, caps with a note, rejects nonsense", () => {
  const notes: string[] = [];
  assert.equal(clampLimit(undefined, 50, 200, notes), 50);
  assert.equal(clampLimit(999, 50, 200, notes), 200);
  assert.match(notes[0], /maximum of 200/);
  assert.throws(() => clampLimit(0, 50, 200, notes), ToolError);
  assert.throws(() => clampLimit("many", 50, 200, notes), ToolError);
});
