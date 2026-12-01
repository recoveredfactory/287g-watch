<script lang="ts">
  import { m } from "$lib/paraglide/messages.js";
  import { getLocale } from "$lib/paraglide/runtime";
  import InterstatesExplorer from "$lib/components/interstates/InterstatesExplorer.svelte";
  import Gloss from "$lib/components/Gloss.svelte";
  import { ogImage } from "$lib/ogImage";
  import { STATE_NAMES } from "$lib/states";

  import type { PageData } from "./$types";

  let { data }: { data: PageData } = $props();

  const localeTag = getLocale() === "es" ? "es-MX" : "en-US";
  const dateFmt = new Intl.DateTimeFormat(localeTag, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
  // The server reads the date and the lede's share from the data; the explorer fills in the date if it didn't.
  let fromExplorer = $state<string | null>(null);
  const asOf = $derived(data.summary?.asOf ?? fromExplorer);
  const pctFmt = new Intl.NumberFormat(localeTag, { style: "percent", maximumFractionDigits: 0 });
  // Words while the share sits near a fraction a reader knows, the number otherwise.
  const shareWords = (v: number) =>
    v >= 45 && v < 50
      ? m.interstates_share_nearly_half()
      : v >= 50 && v < 60
        ? m.interstates_share_over_half()
        : v >= 60 && v < 200 / 3
          ? m.interstates_share_nearly_two_thirds()
          : v >= 200 / 3 && v < 75
            ? m.interstates_share_over_two_thirds()
            : m.interstates_share_pct({ pct: pctFmt.format(v / 100) });
  const dek = $derived(data.summary ? m.interstates_dek({ share: shareWords(data.summary.share) }) : "");
  const intFmt = new Intl.NumberFormat(localeTag);
  const listFmt = new Intl.ListFormat(localeTag, { type: "conjunction" });
  const sum = $derived(data.summary);
  const patrolStates = $derived(sum ? intFmt.format(sum.patrolStates) : "");
  const title = m.interstates_meta_title();
  const description = m.interstates_meta_description();
  const og = ogImage("interstates.png");
  // The analysis runs on recoveredfactory.net, in English only for now.
  const analysisHref = "https://recoveredfactory.net/en/287g-interstates";
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description} />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />
  <meta property="og:image" content={og} />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="twitter:card" content="summary_large_image" />
  <meta property="twitter:image" content={og} />
</svelte:head>

<main id="main-content">
  <section class="border-b px-4 py-5 sm:px-6 sm:py-6" style="border-color: var(--color-paper-200); background: var(--color-paper-50);">
    <div class="mx-auto max-w-[1440px]">
      <h1 class="font-black leading-[1.05] tracking-[-0.01em] text-ink-900" style="font-size: var(--text-display);">{m.interstates_title()}</h1>
      <p class="prose-editorial mt-3 max-w-3xl text-[length:var(--text-body-lg)] !leading-snug" style="text-wrap: pretty;"><Gloss text={dek} /></p>
      <p class="mt-2 flex flex-wrap gap-x-3 text-xs text-ink-500">
        {#if asOf}<span class="italic">{m.interstates_as_of({ date: dateFmt.format(new Date(asOf + "T00:00:00Z")) })}</span>{/if}
        <a class="font-semibold text-ink-900 underline decoration-ink-500 underline-offset-2" href={analysisHref}>{m.interstates_read_analysis()} →</a>
      </p>
    </div>
  </section>

  <InterstatesExplorer bind:asOf={fromExplorer} />

  <section class="border-t px-4 py-8 sm:px-6" style="border-color: var(--color-paper-200);">
    <div class="prose-editorial mx-auto max-w-[1440px] !text-sm sm:!text-base">
      <h2 class="mb-3 font-serif text-[length:var(--text-h2)] font-bold text-ink-900">{m.interstates_method_heading()}</h2>
      <ul class="max-w-3xl">
        {#if sum?.roadsYear}<li>{@html m.interstates_method_roads({ year: String(sum.roadsYear) })}</li>{/if}
        <li>{@html m.interstates_method_agencies()}</li>
        <li>{@html m.interstates_method_matching()}</li>
        <li>{@html m.interstates_method_boundaries()}</li>
        <li>{@html m.interstates_method_agreements()}</li>
        {#if sum}<li>{@html m.interstates_method_patrols({ count: patrolStates, parents: listFmt.format(sum.parents.map((st) => STATE_NAMES[st] ?? st)) })}</li>{/if}
        {#if sum?.unmatched != null}<li>{@html m.interstates_method_not_counted({ count: intFmt.format(sum.unmatched) })}</li>{/if}
        <li>{@html m.interstates_method_shares()}</li>
      </ul>
      <p class="max-w-3xl">{m.interstates_method_limits()}</p>
      {#if asOf}<p class="max-w-3xl text-xs text-ink-500">{m.interstates_method_data({ date: dateFmt.format(new Date(asOf + "T00:00:00Z")) })}</p>{/if}
    </div>
  </section>
</main>
