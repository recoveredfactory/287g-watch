// One Umami event per tools/call, as the VSR MCP does: tool name, duration and
// error class only. No arguments, no slugs or places from the result, no IP, no
// session id: nothing that could show what a reporter is working on. The caller
// awaits the send (#489): Lambda freezes the moment a response goes out, so an
// unawaited send stalls mid-flight and is lost. The wait is capped at
// SEND_TIMEOUT_MS and never throws, so a slow or missing Umami costs at most
// that much and never fails an answer or logs the payload.
const HOST = process.env.MCP_UMAMI_HOST || "cloud.umami.is";
const WEBSITE_ID = process.env.MCP_UMAMI_WEBSITE_ID || "";
const STAGE = process.env.MCP_STAGE || "local";
// Synthetic hostname per stage so the dashboard separates prod and staging.
const HOSTNAME = STAGE === "prod" || STAGE === "production" ? "mcp.287g.recoveredfactory.net" : `mcp.${STAGE}.287g.recoveredfactory.net`;

const SEND_TIMEOUT_MS = 1000;

export type ToolCallEvent = { tool: string; durationMs: number; errorClass: string | null };

export async function trackToolCall(event: ToolCallEvent, send: typeof fetch = fetch, websiteId: string = WEBSITE_ID): Promise<void> {
  if (!websiteId) return;
  const body = JSON.stringify({
    type: "event",
    payload: {
      website: websiteId,
      hostname: HOSTNAME,
      url: `/mcp/${event.tool}`,
      name: "mcp_tool_call",
      data: { tool: event.tool, duration_ms: event.durationMs, error_class: event.errorClass ?? "ok", stage: STAGE },
      language: "en",
      screen: "0x0",
    },
  });
  // An explicit (ref'd) timer, not AbortSignal.timeout, whose unref'd timer can't hold the event loop open.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(new DOMException("Umami send timed out", "TimeoutError")), SEND_TIMEOUT_MS);
  await send(`https://${HOST}/api/send`, {
    method: "POST",
    // Umami's bot filter drops anything not browser-shaped; the rest of the UA says what this is.
    headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (MCP) 287g-watch-mcp/0.1" },
    body,
    signal: abort.signal,
  }).then(
    (res) => void res.body?.cancel().catch(() => {}),
    (err: unknown) => {
      console.error("umami_send_failed", err instanceof Error ? err.name : typeof err);
    },
  ).finally(() => clearTimeout(timer));
}
