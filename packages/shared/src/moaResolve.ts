// ~10% of agencies have no structured agreements[] records, so their only MOA
// link is the flat moa_url field, which upstream is a GitHub directory listing,
// not a document. packages/web/scripts/resolve-moa-documents.mjs resolves the
// real file(s) inside each directory into data/moa-documents.json. Agencies
// with structured agreements already carry a per-model /blob/ pdf_url from the
// pipeline; a /blob/ URL is never a key here, so the lookup is a no-op for them.
export type ResolvedDoc = { name: string; url: string; model: string | null };
export type MoaDocuments = Record<string, ResolvedDoc[]>;

export function makeResolveMoaUrl(docs: MoaDocuments) {
  return function resolveMoaUrl(url: string | undefined, preferModel?: string | null): string | undefined {
    if (!url) return url;
    const files = docs[url];
    if (!files || files.length === 0) return url;
    const preferred = preferModel ? files.find((f) => f.model === preferModel) : null;
    return (preferred ?? files[0]).url;
  };
}
