// Everything a tool returns passes through here: third-party text is cleaned and capped.

const MAX_STRING = 500;
const MAX_LONG_STRING = 2000;
const LONG_FIELDS = new Set(["text", "tldr", "summary", "note", "notes", "description"]);

export function cleanString(s: string, max = MAX_STRING): string {
  const cleaned = s
    .replace(/<[^>]*>/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > max ? cleaned.slice(0, max - 1) + "…" : cleaned;
}

export function sanitize<T>(value: T, key?: string): T {
  if (typeof value === "string") return cleanString(value, key && LONG_FIELDS.has(key) ? MAX_LONG_STRING : MAX_STRING) as T;
  if (Array.isArray(value)) return value.map((v) => sanitize(v, key)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitize(v, k);
    }
    return out as T;
  }
  return value;
}

// Plain text plus the links an HTML brief carried, so the links can be cited
// in sources[] instead of riding inside the prose.
export function htmlToText(html: string): { text: string; links: { url: string; text: string }[] } {
  const links: { url: string; text: string }[] = [];
  for (const m of html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gis)) {
    links.push({ url: decodeEntities(m[1]), text: cleanString(m[2], 200) });
  }
  const text = decodeEntities(html.replace(/<\/(p|li|h\d|div|br)>/gi, "\n").replace(/<[^>]*>/g, ""))
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
  return { text, links };
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

// Lowercase, accents stripped, punctuation folded to spaces: "Doña Ana" and "Dona Ana" match.
export function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
