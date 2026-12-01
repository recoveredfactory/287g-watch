<script lang="ts">
  import { getLocale } from "$lib/paraglide/runtime";
  import { m } from "$lib/paraglide/messages.js";
  import type { StateElections } from "$lib/elections";

  export let stateName: string;
  export let elections: StateElections;

  const localeTag = getLocale() === "es" ? "es-MX" : "en-US";
  const num = new Intl.NumberFormat(localeTag);

  // A message split around its parameters, so the figures and names can be set in bold.
  type Part = { text: string; bold: boolean };
  function bolded<P extends Record<string, string>>(message: (params: P) => string, params: P): Part[] {
    const marked = Object.fromEntries(Object.keys(params).map((k) => [k, `\u0000${k}\u0000`])) as P;
    return message(marked).split("\u0000").map((piece, i) => (i % 2 ? { text: params[piece as keyof P], bold: true } : { text: piece, bold: false }));
  }
  // The 2026 races first: who is on the ballot is the news, and the 2024 vote is context.
  $: lines = [
    Object.keys(elections.races).length > 0 &&
      bolded(m.elections_state_races_line, { count: num.format(Object.keys(elections.races).length), total: num.format(elections.agencyCount), year: "2026" }),
    elections.agenciesInTrumpCounties > 0 &&
      bolded(m.elections_state_won_line, { count: num.format(elections.agenciesInTrumpCounties), total: num.format(elections.agenciesWithResult), candidate: m.elections_party_trump(), year: "2024" }),
    elections.agenciesInHarrisCounties > 0 &&
      bolded(m.elections_state_won_line, { count: num.format(elections.agenciesInHarrisCounties), total: num.format(elections.agenciesWithResult), candidate: m.elections_party_harris(), year: "2024" }),
  ].filter((l): l is Part[] => !!l);
</script>

<section id="elections" class="mt-10 scroll-mt-24" aria-labelledby="elections-heading">
  <h2 id="elections-heading" class="font-serif text-lg font-bold text-ink-900 sm:text-xl">
    {m.elections_state_heading({ state: stateName })}
  </h2>

  <ul class="mt-3 list-disc space-y-1.5 pl-5 text-ink-700">
    {#each lines as line}
      <li>{#each line as part}{#if part.bold}<b class="font-semibold text-ink-900">{part.text}</b>{:else}{part.text}{/if}{/each}</li>
    {/each}
  </ul>

  <p class="mt-3 text-xs text-ink-500">
    <span class="font-semibold">{m.elections_source_label()}:</span>
    <a href={elections.voteSource.url} target="_blank" rel="noreferrer" title={elections.voteSource.title} class="text-ink-500 hover:text-ink-900">{elections.voteSource.publisher}</a>
    ·
    <a href={elections.sheriffSource.url} target="_blank" rel="noreferrer" title={elections.sheriffSource.title} class="text-ink-500 hover:text-ink-900">{elections.sheriffSource.publisher}</a>
  </p>
</section>
