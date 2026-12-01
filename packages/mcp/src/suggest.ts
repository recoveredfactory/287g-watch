import { fold } from "./sanitize.ts";

// Copied from packages/pipeline/ingest.ts (the two packages share no code by convention).
export function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

// The closest slugs to a miss, compared on folded names so a typo or a missing
// accent still finds the record.
// A slug ends in its state ("…-id"), so a miss is compared with that state's agencies first.
export function nearestSlugs(query: string, agencies: { slug: string; name: string; state: string }[], count = 3): string[] {
  const q = fold(query.replace(/-[a-z]{2}(-\d+)?$/, "").replace(/-/g, " "));
  const st = query.match(/-([a-z]{2})(-\d+)?$/)?.[1].toUpperCase();
  const inState = st ? agencies.filter((a) => a.state === st) : [];
  return (inState.length ? inState : agencies)
    .map((a) => ({ slug: a.slug, d: editDistance(q, fold(a.name)) }))
    .sort((x, y) => x.d - y.d || x.slug.localeCompare(y.slug))
    .slice(0, count)
    .map((x) => x.slug);
}
