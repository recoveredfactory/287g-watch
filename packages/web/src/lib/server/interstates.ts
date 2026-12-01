// The /interstates data, decoded once per server instance for the pages that read it (#397, #399). interstates.json
// is rebuilt with every build (copy-static-data.mjs), so these move with the rest of the site.
import { decode, stateShares, summarize, type RawDoc, type StateShare, type Summary } from "$lib/interstates/model";
import { readStaticData } from "$lib/server/staticData";

type Derived = { summary: Summary; states: Record<string, StateShare> };
let cached: Promise<Derived | null> | null = null;

async function build(): Promise<Derived | null> {
  const raw = await readStaticData<RawDoc>("interstates.json");
  if (!raw) return null;
  const m = decode(raw);
  return { summary: summarize(m), states: stateShares(m) };
}

export function interstates(): Promise<Derived | null> {
  cached ??= build().catch(() => ((cached = null), null));
  return cached;
}
