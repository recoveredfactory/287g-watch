// One ledger entry per answer: what was looked up, against which data. A
// reporter collects the entries of a session to cite exactly what they saw and
// to re-check it later against the same dataset versions. No timestamp: the
// data versions identify the lookup, and two identical calls stay identical.
import { createHash } from "node:crypto";
import type { Provenance } from "./types.ts";

export type LedgerEntry = {
  tool: string;
  args: Record<string, unknown>;
  // The datasets the answer drew on, by stable name, with the version served.
  datasets: Record<string, { file: string; as_of: string | null; sha256: string }>;
  commit: string;
  built: string;
  // sha256 of the envelope's `data` as serialized in the text block.
  data_sha256: string;
};

// `as_of` keys name datasets; `roster` stands for the three roster files.
const EXPANDS: Record<string, string[]> = { roster: ["roster", "terminated", "pending"] };

export function ledgerEntry(tool: string, args: Record<string, unknown>, envelope: { data: unknown; as_of: Record<string, string> }, provenance: Provenance, exact: LedgerEntry["datasets"] = {}): LedgerEntry {
  const datasets: LedgerEntry["datasets"] = {};
  for (const key of Object.keys(envelope.as_of)) {
    for (const name of EXPANDS[key] ?? [key]) {
      const d = provenance.datasets[name];
      if (d) datasets[name] = { file: d.file, as_of: d.as_of, sha256: d.sha256 };
    }
  }
  // A file the tool read itself (one state's news brief) replaces the manifest's row for that name, which describes the index.
  Object.assign(datasets, exact);
  return {
    tool,
    args: Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined)),
    datasets,
    commit: provenance.commit,
    built: provenance.built,
    data_sha256: createHash("sha256").update(JSON.stringify(envelope.data)).digest("hex"),
  };
}
