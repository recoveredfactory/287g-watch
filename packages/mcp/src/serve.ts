// Local server for the Inspector and scripts/mcp-check.mjs:
//   MCP_SITE_ORIGIN=https://287g.recoveredfactory.net node --experimental-strip-types src/serve.ts
// Serves POST /mcp on PORT (default 8787) with data fetched from MCP_DATA_ORIGIN
// (default: the site origin), exactly as the Lambda does.
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { createHttpHandler } from "./http.ts";
import { createDataSource } from "./loader.ts";

const siteOrigin = process.env.MCP_SITE_ORIGIN || "https://287g.recoveredfactory.net";
const port = Number(process.env.PORT || 8787);
const dataOrigin = process.env.MCP_DATA_ORIGIN || siteOrigin;

// MCP_DATA_DIR=../web/static/data/dist answers the loader's GETs from disk, for
// running the contract suite before the site has deployed provenance.json.
const dataDir = process.env.MCP_DATA_DIR;
const fromDisk = dataDir
  ? async (url: string) => {
      const file = resolve(dataDir, new URL(url).pathname.replace(/^\/data\/dist\//, ""));
      return existsSync(file) ? new Response(readFileSync(file), { status: 200 }) : new Response("not found", { status: 404 });
    }
  : undefined;

const handle = createHttpHandler({ source: createDataSource({ dataOrigin, fetch: fromDisk }), siteOrigin, dataOrigin });

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  const method = req.method ?? "GET";
  const request = new Request(`http://localhost:${port}${req.url ?? "/"}`, { method, headers, body: method === "GET" || method === "HEAD" ? undefined : Buffer.concat(chunks) });
  let response: Response;
  try {
    response = await handle(request);
  } catch (e) {
    console.error(e);
    response = new Response("Internal error", { status: 500 });
  }
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, () => console.log(`mcp: http://localhost:${port}/mcp  data from ${dataDir ?? dataOrigin}`));
