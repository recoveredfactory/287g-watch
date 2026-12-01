import { countAgencies } from "./count_agencies.ts";
import { countIceRecords } from "./count_ice_records.ts";
import { exportDataset } from "./export_dataset.ts";
import { getAgency } from "./get_agency.ts";
import { getAgreementText } from "./get_agreement_text.ts";
import { getInterstate } from "./get_interstate.ts";
import { getStateSummary } from "./get_state_summary.ts";
import { listNews } from "./list_news.ts";
import { listRosterChanges } from "./list_roster_changes.ts";
import { searchAgencies } from "./search_agencies.ts";
import type { ToolDef } from "../types.ts";
import { getEntry } from "../entries.ts";

// Every tool takes lang. The envelope's page links follow it (server.ts), so a
// person writing in Spanish is sent to the Spanish pages; get_state_summary
// also returns its news brief in that language.
const LANG = { type: "string", enum: ["en", "es"], description: "es for Spanish page links. Default en" } as const;
const withLang = (tool: ToolDef<any, unknown>): ToolDef<any, unknown> => {
  const props = (tool.inputSchema.properties ?? {}) as Record<string, unknown>;
  return props.lang ? tool : { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...props, lang: LANG } } };
};

// Registration order is the listing order; keep it fixed so clients can cache tools/list.
const ALL: ToolDef<any, unknown>[] = [searchAgencies, getAgency, getAgreementText, listRosterChanges, getStateSummary, listNews, countAgencies, countIceRecords, getInterstate, exportDataset, getEntry];
export const TOOLS: ToolDef<any, unknown>[] = ALL.map(withLang);
