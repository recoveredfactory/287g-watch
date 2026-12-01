import { ToolError } from "../envelope.ts";
import type { ResourceLink, ToolDef } from "../types.ts";

export type ExportArgs = { dataset?: "agencies_csv" | "data_dictionary" | "provenance" };

// Datasets by their stable provenance names; the manifest itself is the third option.
const DATASETS = {
  agencies_csv: { mimeType: "text/csv", title: "287(g) agencies, every active and departed agency, one row each" },
  data_dictionary: { mimeType: "text/csv", title: "Column descriptions for the agencies CSV" },
} as const;
const MANIFEST = { file: "provenance.json", mimeType: "application/json", title: "Checksums, dates, sources and license for every dataset the site ships" } as const;

export const exportDataset: ToolDef<ExportArgs, Record<string, unknown>> = {
  name: "export_dataset",
  title: "Download a dataset",
  description:
    "Links to the full downloadable files instead of inlining rows: the agencies CSV (every active and departed 287(g) agency), its data dictionary, or the provenance manifest. Each link carries the record count, the data's as-of date, its sha256 and the CC BY 4.0 license. Omit dataset to list all three.",
  inputSchema: {
    type: "object",
    properties: {
      dataset: { type: "string", enum: ["agencies_csv", "data_dictionary", "provenance"], description: "Omit for all three" },
    },
    additionalProperties: false,
  },
  run(args, data, ctx) {
    const keys = ["agencies_csv", "data_dictionary", "provenance"] as const;
    if (args.dataset && !keys.includes(args.dataset)) throw new ToolError("dataset must be agencies_csv, data_dictionary or provenance");
    const wanted = args.dataset ? [args.dataset] : keys;
    const items = wanted.map((key) => {
      if (key === "provenance") {
        return { key, url: `${ctx.dataOrigin}/data/dist/${MANIFEST.file}`, title: MANIFEST.title, mimeType: MANIFEST.mimeType, records: Object.keys(data.provenance.datasets).length, bytes: undefined, sha256: undefined, as_of: data.provenance.built.slice(0, 10) };
      }
      const d = data.provenance.datasets[key];
      if (!d) throw new ToolError(`dataset ${key} is not in this build's provenance manifest`);
      return { key, url: `${ctx.dataOrigin}/data/dist/${d.file}`, title: DATASETS[key].title, mimeType: DATASETS[key].mimeType, records: d.records, bytes: d.bytes, sha256: d.sha256, as_of: d.as_of ?? data.provenance.roster.snapshot_date };
    });
    const links: ResourceLink[] = items.map((i) => ({ type: "resource_link", uri: i.url, name: i.title, description: i.sha256 ? `${i.records} records, as of ${i.as_of}, sha256 ${i.sha256}` : `${i.records} datasets, built ${i.as_of}`, mimeType: i.mimeType, size: i.bytes }));
    return {
      data: { files: items, attribution: `${data.provenance.site.attribution}, ${data.provenance.site.short}` },
      as_of: Object.fromEntries(items.map((i) => [i.key, i.as_of])),
      sources: items.map((i) => ({ title: i.title, url: i.url, publisher: "287(g) Watch", retrieved: data.provenance.built.slice(0, 10) })),
      notes: [
        "Share and adapt, including commercially, with credit. Do not alter the figures.",
        data.provenance.site.license_note,
        ...(wanted.includes("agencies_csv") ? [`The agencies CSV holds the ${data.active.length} active and ${data.terminated.length} departed agencies. The ${data.pending.length} pending ${data.pending.length === 1 ? "agency" : "agencies"} (missing from the latest snapshots, not yet counted as departed) ${data.pending.length === 1 ? "is" : "are"} not in it; search_agencies with status pending lists them`] : []),
      ],
      links,
    };
  },
};
