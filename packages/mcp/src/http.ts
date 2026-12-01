// The request handler shared by the Lambda entry (handler.ts) and the local
// server (serve.ts). Both protocol dialects answer in JSON; nothing streams.
import { createMcpHandler, isJsonContentType, isLegacyRequest, originValidationResponse, WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import { DataError } from "./errors.ts";
import type { DataSource } from "./loader.ts";
import { buildServer } from "./server.ts";

export const MAX_BODY = 65_536;

export type HttpOptions = {
  source: DataSource;
  // Public origin of the site, for links to pages and the Origin check.
  siteOrigin: string;
  // Where /data/dist is served, for download links; the same origin the loader reads.
  dataOrigin: string;
  // Extra Origin hosts to allow (the Inspector's localhost is always allowed).
  allowedOriginHosts?: string[];
};

const NO_STORE = { "cache-control": "no-store" };

// A person who opens the address in a browser goes to the page that explains it
// (#483). An MCP client's GET on /mcp asks for an event stream and must still get
// 405 ("no streaming here"), and /.well-known stays 404 so clients read "no sign-in".
function isBrowser(request: Request): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const accept = request.headers.get("accept") ?? "";
  return accept.includes("text/html") && !accept.includes("text/event-stream");
}

export function createHttpHandler(opts: HttpOptions): (request: Request) => Promise<Response> {
  const siteHost = new URL(opts.siteOrigin).host;
  const allowed = [siteHost, "localhost", "127.0.0.1", ...(opts.allowedOriginHosts ?? [])];
  const factory = async () => buildServer(await opts.source.load(), { origin: opts.siteOrigin, dataOrigin: opts.dataOrigin });
  // The data could not be fetched or did not match the manifest: say so, and let the client retry.
  const unavailable = (e: DataError) => new Response(`Data unavailable: ${e.message}`, { status: 503, headers: { "retry-after": "60", ...NO_STORE } });
  // Rejected requests and transport errors are otherwise visible only to the client.
  const onerror = (e: Error) => console.error("mcp:", e.message);
  const modern = createMcpHandler(factory, { legacy: "reject", responseMode: "json", keepAliveMs: 0, maxRequestBodySize: MAX_BODY, onerror });

  return async (request) => {
    const path = new URL(request.url).pathname.replace(/\/+$/, "");
    if (isBrowser(request) && !path.startsWith("/.well-known")) return new Response(null, { status: 302, headers: { location: `${opts.siteOrigin}/connect`, vary: "accept", ...NO_STORE } });
    if (path !== "/mcp") return new Response("Not found", { status: 404, headers: NO_STORE });
    if (request.method !== "POST") {
      return new Response("Method not allowed. POST JSON-RPC to this endpoint.", { status: 405, headers: { allow: "POST", ...NO_STORE } });
    }
    const rejected = originValidationResponse(request, allowed);
    if (rejected) return rejected;
    const length = Number(request.headers.get("content-length") ?? 0);
    if (length > MAX_BODY) return new Response("Request body too large", { status: 413, headers: NO_STORE });
    if (!isJsonContentType(request.headers.get("content-type"))) return new Response("Content-Type must be application/json", { status: 415, headers: NO_STORE });
    // The cap holds without a Content-Length too, and batches are refused in both dialects (the 2025 transport would accept them).
    const text = await request.clone().text();
    if (text.length > MAX_BODY) return new Response("Request body too large", { status: 413, headers: NO_STORE });
    if (text.trimStart().startsWith("[")) {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "JSON-RPC batch requests are not supported; send one request per POST" } }), { status: 400, headers: { "content-type": "application/json", ...NO_STORE } });
    }

    let response: Response;
    try {
      await opts.source.load();
    } catch (e) {
      if (e instanceof DataError) return unavailable(e);
      throw e;
    }
    // Second parameter is an already-parsed body; the options come third.
    if (await isLegacyRequest(request, undefined, { maxRequestBodySize: MAX_BODY })) {
      const server = await factory();
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      transport.onerror = onerror;
      await server.connect(transport);
      try {
        response = await transport.handleRequest(request);
      } finally {
        await transport.close();
        await server.close();
      }
    } else {
      response = await modern.fetch(request);
    }
    response.headers.set("cache-control", "no-store");
    return response;
  };
}
