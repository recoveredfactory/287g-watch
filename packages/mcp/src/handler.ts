// AWS Lambda entry behind a Function URL (buffered, payload format 2.0).
// Environment, all set by sst.config.ts:
//   MCP_SITE_ORIGIN       https://287g.recoveredfactory.net   (resource links, Origin check)
//   MCP_DATA_ORIGIN       where /data/dist is served; defaults to MCP_SITE_ORIGIN
//   MCP_ALLOWED_ORIGINS   optional comma-separated extra Origin hosts
import { createHttpHandler } from "./http.ts";
import { createDataSource } from "./loader.ts";

type FunctionUrlEvent = {
  rawPath: string;
  rawQueryString?: string;
  headers: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
  requestContext: { http: { method: string } };
};

type FunctionUrlResult = { statusCode: number; headers: Record<string, string>; body: string; isBase64Encoded: false };

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`mcp: ${name} is not set`);
  return v;
}

const siteOrigin = required("MCP_SITE_ORIGIN");
const dataOrigin = process.env.MCP_DATA_ORIGIN || siteOrigin;
const source = createDataSource({ dataOrigin });
const handle = createHttpHandler({
  source,
  siteOrigin,
  dataOrigin,
  allowedOriginHosts: (process.env.MCP_ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
});

export function toRequest(event: FunctionUrlEvent): Request {
  const host = event.headers.host ?? event.headers.Host ?? "localhost";
  const query = event.rawQueryString ? `?${event.rawQueryString}` : "";
  const headers = new Headers();
  for (const [k, v] of Object.entries(event.headers)) if (v !== undefined) headers.set(k, v);
  const method = event.requestContext.http.method;
  const body = event.body === undefined ? undefined : event.isBase64Encoded ? Buffer.from(event.body, "base64") : event.body;
  return new Request(`https://${host}${event.rawPath}${query}`, { method, headers, body: method === "GET" || method === "HEAD" ? undefined : body });
}

export async function toResult(response: Response): Promise<FunctionUrlResult> {
  const headers: Record<string, string> = {};
  response.headers.forEach((v, k) => {
    headers[k] = v;
  });
  return { statusCode: response.status, headers, body: await response.text(), isBase64Encoded: false };
}

export async function handler(event: FunctionUrlEvent): Promise<FunctionUrlResult> {
  return toResult(await handle(toRequest(event)));
}
