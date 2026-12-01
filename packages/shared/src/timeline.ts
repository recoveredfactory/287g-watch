export type TimelinePoint = {
  date: string;
  total: number;
  jail: number;
  taskforce: number;
  wso: number;
};

interface AgencyWithHistory {
  slug: string;
  history?: { date: string; added: string[]; removed: string[] }[];
}

// The ingest unions history across upstream rows that share a historyKey, so
// duplicate rows of one real-world agency (separate per-model agreements)
// carry identical event lists. Replaying every row would double-count its
// models; replay one carrier per key. The key is normalized the way ingest's
// historyKey is, since duplicate rows can differ by punctuation glyph.
export function historyCarriers<T extends { state: string; name: string }>(agencies: T[]): T[] {
  const seen = new Set<string>();
  return agencies.filter((a) => {
    const k = `${a.state}\x00${a.name.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim()}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function buildTimeline(agencies: AgencyWithHistory[]): TimelinePoint[] {
  const byDate = new Map<string, { slug: string; added: string[]; removed: string[] }[]>();

  for (const a of agencies) {
    for (const h of a.history ?? []) {
      let evts = byDate.get(h.date);
      if (!evts) { evts = []; byDate.set(h.date, evts); }
      evts.push({ slug: a.slug, added: h.added, removed: h.removed });
    }
  }

  const dates = [...byDate.keys()].sort();
  if (dates.length < 2) return [];

  const active: Record<string, Set<string>> = {
    "Jail Enforcement Model": new Set(),
    "Task Force Model": new Set(),
    "Warrant Service Officer": new Set(),
  };

  return dates.map(date => {
    for (const { slug, added, removed } of byDate.get(date) ?? []) {
      for (const m of added) active[m]?.add(slug);
      for (const m of removed) active[m]?.delete(slug);
    }
    const all = new Set([
      ...active["Jail Enforcement Model"],
      ...active["Task Force Model"],
      ...active["Warrant Service Officer"],
    ]);
    return {
      date,
      total: all.size,
      jail: active["Jail Enforcement Model"].size,
      taskforce: active["Task Force Model"].size,
      wso: active["Warrant Service Officer"].size,
    };
  });
}
