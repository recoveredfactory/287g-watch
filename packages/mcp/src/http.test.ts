import assert from "node:assert/strict";
import { test } from "node:test";
import { createHttpHandler } from "./http.ts";
import { DataError } from "./loader.ts";
import { fixtureData } from "./fixtures/data.ts";

const site = "https://287g.recoveredfactory.net";
const initialize = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } };
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${site}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify(body) });

test("a data failure answers 503 with the reason and retry-after, not a crash", async () => {
  const handle = createHttpHandler({ source: { load: () => Promise.reject(new DataError("provenance.json: HTTP 403")), settle: async () => {} }, siteOrigin: site, dataOrigin: site });
  const res = await handle(post(initialize));
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("retry-after"), "60");
  assert.match(await res.text(), /provenance\.json: HTTP 403/);
});

test("with data, a 2025 initialize is answered in JSON by the stateless leg", async () => {
  const data = fixtureData();
  const handle = createHttpHandler({ source: { load: async () => data, settle: async () => {} }, siteOrigin: site, dataOrigin: site });
  const res = await handle(post(initialize));
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /^application\/json/);
  const json = (await res.json()) as { result?: { protocolVersion?: string } };
  assert.equal(json.result?.protocolVersion, "2025-06-18");
});

test("wrong path, method, origin and content type are refused before any data is loaded", async () => {
  let loads = 0;
  const handle = createHttpHandler({ source: { load: async () => (loads++, fixtureData()), settle: async () => {} }, siteOrigin: site, dataOrigin: site });
  assert.equal((await handle(new Request(`${site}/other`, { method: "POST" }))).status, 404);
  assert.equal((await handle(new Request(`${site}/mcp`))).status, 405);
  assert.equal((await handle(post(initialize, { origin: "https://evil.example" }))).status, 403);
  assert.equal((await handle(new Request(`${site}/mcp`, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" }))).status, 415);
  assert.equal(loads, 0);
});

test("a browser that opens the address goes to /connect; clients and .well-known probes are answered as before (#483)", async () => {
  let loads = 0;
  const handle = createHttpHandler({ source: { load: async () => (loads++, fixtureData()), settle: async () => {} }, siteOrigin: site, dataOrigin: site });
  const browser = { accept: "text/html,application/xhtml+xml,*/*;q=0.8" };
  for (const path of ["/mcp", "/", "/anything"]) {
    const res = await handle(new Request(`${site}${path}`, { headers: browser }));
    assert.equal(res.status, 302, path);
    assert.equal(res.headers.get("location"), `${site}/connect`);
  }
  assert.equal((await handle(new Request(`${site}/mcp`, { headers: { accept: "text/event-stream" } }))).status, 405);
  assert.equal((await handle(new Request(`${site}/.well-known/oauth-protected-resource`, { headers: browser }))).status, 404);
  assert.equal((await handle(new Request(`${site}/mcp`, { method: "POST", headers: browser, body: "{}" }))).status !== 302, true);
  assert.equal(loads, 0);
});

test("a JSON-RPC batch is refused with -32600 in both dialects", async () => {
  const handle = createHttpHandler({ source: { load: async () => fixtureData(), settle: async () => {} }, siteOrigin: site, dataOrigin: site });
  const dialects: Record<string, string>[] = [{}, { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list" }];
  for (const headers of dialects) {
    const res = await handle(post([initialize, initialize], headers));
    assert.equal(res.status, 400);
    const json = (await res.json()) as { error?: { code?: number } };
    assert.equal(json.error?.code, -32600);
  }
});

test("a body over 64 KB is refused even without a Content-Length header", async () => {
  const handle = createHttpHandler({ source: { load: async () => fixtureData(), settle: async () => {} }, siteOrigin: site, dataOrigin: site });
  const req = new Request(`${site}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...initialize, pad: "x".repeat(70_000) }) });
  req.headers.delete("content-length");
  assert.equal((await handle(req)).status, 413);
});

test("a wrong parameter name is named in the error, with the one meant (#408)", async () => {
  const data = fixtureData();
  const handle = createHttpHandler({ source: { load: async () => data, settle: async () => {} }, siteOrigin: site, dataOrigin: site });
  const call = async (args: Record<string, unknown>) => {
    const res = await handle(post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_news", arguments: args } }, { "mcp-protocol-version": "2025-06-18" }));
    return JSON.stringify(await res.json());
  };
  const wrong = await call({ state: "FL", query: "Collier" });
  assert.match(wrong, /query is not a parameter of list_news; did you mean q\?/);
  assert.match(wrong, /Its parameters are state, language/);
  assert.doesNotMatch(await call({ state: "FL", q: "Collier" }), /not a parameter/);
  assert.match(await call({ state: 7 }), /must be string/, "other errors are still ajv's");
});
