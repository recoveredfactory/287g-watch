import moaDocuments from "./data/moa-documents.json" with { type: "json" };
// Self-reference through the package exports map: resolvable by Vite and by Node alike.
import { makeResolveMoaUrl, type MoaDocuments } from "shared/moaResolve";

// The site bundles the map; the MCP server fetches the same file from
// /data/dist/moa_documents.json and builds its resolver with makeResolveMoaUrl.
export const resolveMoaUrl = makeResolveMoaUrl(moaDocuments as MoaDocuments);
