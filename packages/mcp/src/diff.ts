import { historyCarriers } from "shared/timeline";
import type { AgencyRecord } from "./types.ts";

export type ChangeKind = "added" | "removed" | "model_change";

export type RosterChange = {
  date: string;
  slug: string;
  name: string;
  state: string;
  kind: ChangeKind;
  added?: string[];
  removed?: string[];
};

// What the roster snapshots recorded between two dates, inclusive. One real
// agency can sit in several roster rows with identical history, so events are
// replayed from one carrier per agency, like the homepage trend.
//
// The kind is read off the models held, so there is one rule for every tool
// (#442). From none to some is added: the first listing, or a return after an
// absence. From some to none is removed, dated by the first snapshot without
// the agency, which for a departure is its terminated_date; the pipeline
// checks that they match. Anything else is a model_change. A drop that ends
// the history of an agency not terminated is left out: a pending agency, gone
// from the last one or two snapshots, has not left yet.
export function rosterChanges(agencies: AgencyRecord[], since: string, until: string): RosterChange[] {
  const out: RosterChange[] = [];
  for (const a of historyCarriers(agencies)) {
    const history = a.history ?? [];
    const held = new Set<string>();
    history.forEach((h, i) => {
      const before = [...held];
      for (const m of h.removed) held.delete(m);
      for (const m of h.added) held.add(m);
      if (h.date < since || h.date > until) return;
      const at = { date: h.date, slug: a.slug, name: a.name, state: a.state };
      if (!before.length && held.size) out.push({ ...at, kind: "added", added: h.added });
      else if (before.length && !held.size) {
        if (a.status === "terminated" || i < history.length - 1) out.push({ ...at, kind: "removed", removed: before });
      } else if (h.added.length || h.removed.length) out.push({ ...at, kind: "model_change", added: h.added, removed: h.removed });
    });
  }
  return out.sort((x, y) => y.date.localeCompare(x.date) || x.slug.localeCompare(y.slug));
}

export function summarize(changes: RosterChange[]): { added: number; removed: number; model_changes: number } {
  let added = 0;
  let removed = 0;
  let model_changes = 0;
  for (const c of changes) {
    if (c.kind === "added") added++;
    else if (c.kind === "removed") removed++;
    else model_changes++;
  }
  return { added, removed, model_changes };
}

export function daysBefore(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}
