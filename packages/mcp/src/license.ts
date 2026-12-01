import type { LicenseBlock } from "./envelope.ts";
import type { McpData } from "./types.ts";

export function licenseBlock(data: McpData): LicenseBlock {
  const s = data.provenance.site;
  return { id: s.id, url: s.url, attribution: `${s.attribution}, ${s.short}`, scope: s.license_note, contact: s.contact };
}
