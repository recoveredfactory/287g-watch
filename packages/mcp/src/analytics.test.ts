import assert from "node:assert/strict";
import { test } from "node:test";
import { trackToolCall } from "./analytics.ts";

const event = { tool: "get_entry", durationMs: 12, errorClass: null };

test("the returned promise settles only after Umami answers, so Lambda can't freeze the send (#489)", async () => {
  let answered = false;
  const send = (async () => {
    await new Promise((r) => setTimeout(r, 30));
    answered = true;
    return new Response("{}");
  }) as unknown as typeof fetch;
  await trackToolCall(event, send, "site");
  assert.equal(answered, true);
});

test("a failed or timed-out send resolves without throwing", async () => {
  const fail = (() => Promise.reject(new DOMException("timed out", "TimeoutError"))) as unknown as typeof fetch;
  await assert.doesNotReject(trackToolCall(event, fail, "site"));
});

test("the wait is capped: a send that never answers is aborted within about a second", async () => {
  const hang = ((_url: string, init: RequestInit) =>
    new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as unknown as typeof fetch;
  const t = Date.now();
  await trackToolCall(event, hang, "site");
  assert.ok(Date.now() - t < 1500, `took ${Date.now() - t} ms`);
});

test("without a website id nothing is sent", async () => {
  let calls = 0;
  await trackToolCall(event, (() => (calls++, Promise.resolve(new Response()))) as unknown as typeof fetch, "");
  assert.equal(calls, 0);
});
