import { interstates } from "$lib/server/interstates";

// The page's copy reads its numbers from /data/dist/interstates.json, which every build makes from the agency data
// it ships (packages/pipeline/build-interstates.ts, run by scripts/copy-static-data.mjs; #404). The share in the
// dek, the patrol count and its parent-department states, the unmatched count and the roads' year all come from it;
// "At the start of 2025, none did" is history. The social card is baked from the same file (bake-og.mjs).
export async function load() {
  return { summary: (await interstates())?.summary ?? null };
}
