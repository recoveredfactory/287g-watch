<script lang="ts">
  import type { PageData } from "./$types";
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import { browser } from "$app/environment";
  import { getCachedGeo } from "$lib/geo";
  import { MODEL_ORDER, MODEL_COLORS, MODEL_SHORT } from "$lib/colors";
  import { getLocale } from "$lib/paraglide/runtime";
  import { localizeHref } from "$lib/localizeHref";
  import { m } from "$lib/paraglide/messages.js";
  import Gloss from "$lib/components/Gloss.svelte";
  import NewsAiWarning from "$lib/components/NewsAiWarning.svelte";
  import LegislationBadge from "$lib/components/LegislationBadge.svelte";
  import { SHOW_LEGISLATION_STANCE } from "$lib/features";
  import { ogImage } from "$lib/ogImage";

  // Honor the OS reduced-motion setting when jumping to a state.
  const reduceMotion = browser && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  export let data: PageData;
  $: ({ rows } = data);

  // "rank" keeps the server's own order (agency count, then population, then name).
  let query = "";
  type SortKey = "rank" | "name" | "population";
  let sortKey: SortKey = "rank";
  $: q = query.trim().toLowerCase();
  $: filteredRows = rows
    .filter((r) => !q || r.stateName.toLowerCase().includes(q) || r.abbr.toLowerCase() === q)
    .slice()
    .sort(
      sortKey === "name"
        ? (a, b) => a.stateName.localeCompare(b.stateName)
        : sortKey === "population"
          ? (a, b) => (b.populationServed ?? 0) - (a.populationServed ?? 0)
          : (a, b) => rows.indexOf(a) - rows.indexOf(b),
    );

  const localeTag = getLocale() === "es" ? "es-MX" : "en-US";
  const intFmt = new Intl.NumberFormat(localeTag);
  const popFmt = new Intl.NumberFormat(localeTag, { notation: "compact", maximumFractionDigits: 1 });
  // "1.3 million" in the dek, where the short "1.3M" would read as shorthand.
  const popWordsFmt = new Intl.NumberFormat(localeTag, { notation: "compact", compactDisplay: "long", maximumFractionDigits: 1 });
  // Spanish puts "de" between "millones" and the noun ("20.3 millones de personas") but not after "mil".
  // Below a million, "438,600 people" reads better than "438.6 thousand people".
  const popWords = { format: (n: number) => (n >= 1_000_000 ? popWordsFmt.format(n) + (getLocale() === "es" ? " de" : "") : intFmt.format(Math.round(n / 100) * 100)) };

  // The dek messages mark their bold runs with **…**; the figures go in as plain
  // text, so nothing in them is read as markup.
  type Part = { text: string; bold: boolean };
  const boldRuns = (s: string): Part[] => s.split("**").map((text, i) => ({ text, bold: i % 2 === 1 })).filter((p) => p.text);
  // One sentence for a state's topline figures, dropping the clauses it has no figure for.
  function dekParts(row: { stateName: string; agencyCount: number; populationServed: number | null }, pct: string | null): Part[] {
    const base = { state: row.stateName, count: intFmt.format(row.agencyCount), agencies: row.agencyCount === 1 ? m.state_agency_one() : m.state_agency_other() };
    if (pct !== null && row.populationServed) return boldRuns(m.states_index_dek_full({ ...base, pct, people: popWords.format(row.populationServed) }));
    if (pct !== null) return boldRuns(m.states_index_dek_pct({ ...base, pct }));
    if (row.populationServed) return boldRuns(m.states_index_dek_people({ ...base, people: popWords.format(row.populationServed) }));
    return boldRuns(m.states_index_dek_count(base));
  }


  // "% of local LE agencies" for a card — rounded whole percent, "<1" for
  // participating states that round to 0, null when there's no LEE denominator.
  const leePctLabel = (denom: number | null, num: number | null): string | null => {
    if (!denom || num == null) return null;
    const p = Math.round((num / denom) * 100);
    return num > 0 && p === 0 ? "<1" : String(p);
  };
  $: metaTitle = m.states_index_meta_title();
  $: metaDescription = m.states_index_meta_description({ count: intFmt.format(rows.length) });

  const siteUrl = import.meta.env.PUBLIC_SITE_URL ?? "https://287g.recoveredfactory.net";
  $: canonicalUrl = siteUrl + localizeHref("/states");
  $: jsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: metaTitle,
    description: metaDescription,
    url: canonicalUrl,
    itemListElement: rows.map((row, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: row.stateName,
      url: siteUrl + localizeHref(`/state/${row.abbr.toLowerCase()}`),
    })),
  });

  // Umami custom event (mirrors +layout's trackConversion; no-ops in dev where
  // the script isn't loaded). Passes the state so opens are filterable per state.
  const track = (event: string, data?: Record<string, unknown>) => {
    if (typeof window === "undefined") return;
    const w = window as unknown as {
      umami?: { track?: (e: string, d?: Record<string, unknown>) => void };
    };
    w.umami?.track?.(event, data);
  };


  // ── "Jump to your state" ────────────────────────────────────────────────────
  // Client-side geo (same lookup as the homepage hero) resolves the viewer's
  // state; if it's one of the cards below, offer a one-tap jump. Every navigable
  // state has a row, so a detected US state always resolves to a card.
  let detectedState: string | null = null;
  let bannerDismissed = false;
  let justJumped: string | null = null; // brief highlight on the jumped-to card
  $: detectedRow = detectedState ? rows.find((r) => r.abbr === detectedState) ?? null : null;

  let detectedShownTracked = false;
  $: if (detectedRow && !bannerDismissed && !detectedShownTracked) {
    track("states_index_detected_shown", { state: detectedRow.abbr });
    detectedShownTracked = true;
  }

  onMount(async () => {
    const geo = await getCachedGeo();
    if (geo.state && rows.some((r) => r.abbr === geo.state)) {
      detectedState = geo.state;
    } else {
      track("states_index_detected_failed");
    }
  });

  const jumpToDetected = () => {
    const abbr = detectedState;
    if (!abbr) return;
    track("states_index_jump_detected", { state: abbr });
    if (query) query = "";
    const scroll = () => {
      document
        .getElementById(`state-${abbr}`)
        ?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
      justJumped = abbr;
      setTimeout(() => justJumped === abbr && (justJumped = null), 1800);
    };
    // One frame so a just-cleared search has laid the card out before we scroll to it.
    requestAnimationFrame(scroll);
  };

</script>

<svelte:head>
  <title>{metaTitle}</title>
  <meta name="description" content={metaDescription} />
  <meta property="og:title" content={metaTitle} />
  <meta property="og:description" content={metaDescription} />
  <meta property="og:url" content={canonicalUrl} />
  <meta property="og:image" content={ogImage("states.png")} />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="twitter:card" content="summary_large_image" />
  <meta property="twitter:image" content={ogImage("states.png")} />
  {@html `<script type="application/ld+json">${jsonLd}</` + `script>`}
</svelte:head>

<main id="main-content" class="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
  <!-- ── Header ──────────────────────────────────────────────────────────────── -->
  <header>
    <h1 class="text-2xl font-black text-ink-900 sm:text-3xl">
      {m.states_index_title()}
    </h1>
    <p class="mt-3 max-w-prose text-sm leading-relaxed text-ink-700">
      {m.states_index_subtitle({ count: intFmt.format(rows.length) })}
    </p>

    <!-- Always-on hallucination caution, above the controls and every AI-written
         summary in the cards below. Full container width. Per-card last-built
         dates ride with each state, so there's no global "updated" line here. -->
    <div class="mt-4">
      <NewsAiWarning />
    </div>

    <div class="mt-4 flex flex-wrap items-center gap-2">
      <div class="relative max-w-sm flex-1">
        <svg class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z" />
        </svg>
        <input
          type="search"
          bind:value={query}
          placeholder={m.states_index_search_placeholder()}
          aria-label={m.states_index_search_placeholder()}
          class="w-full rounded-md border border-paper-200 bg-paper-50 py-2 pl-9 pr-3 text-sm text-ink-900 placeholder:text-ink-500 focus:border-ink-700 focus:outline-none focus:ring-1 focus:ring-ink-700"
        />
      </div>
      <select
        bind:value={sortKey}
        aria-label={m.browse_sort_size()}
        class="rounded-md border border-paper-200 bg-paper-50 py-2 pl-3 pr-7 text-sm text-ink-700 focus:border-ink-700 focus:outline-none focus:ring-1 focus:ring-ink-700"
      >
        <option value="rank">{m.browse_sort_size()}</option>
        <option value="name">{m.browse_sort_name()}</option>
        <option value="population">{m.browse_sort_population_opt()}</option>
      </select>
    </div>

    <!-- Geo "jump to your state" banner — shows once client-side geo resolves to
         one of the cards below. Dismissible; self-heals per session via the
         shared geo cache. -->
    {#if detectedRow && !bannerDismissed}
      <div
        class="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-2.5"
        style="border-color: #C87899; background: var(--color-paper-100);"
      >
        <p class="flex items-center gap-2 text-sm text-ink-700">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-4 w-4 shrink-0 text-ink-500" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" />
            <path stroke-linecap="round" stroke-linejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" />
          </svg>
          {m.states_index_detected_lead({ state: detectedRow.stateName })}
        </p>
        <div class="flex shrink-0 items-center gap-1">
          <button
            type="button"
            on:click={jumpToDetected}
            class="whitespace-nowrap rounded bg-ink-900 px-3 py-1.5 text-sm font-semibold text-paper-50 transition-colors hover:bg-ink-700"
          >
            {m.states_index_detected_jump()}
          </button>
          <button
            type="button"
            on:click={() => { bannerDismissed = true; track("states_index_detected_dismissed", { state: detectedRow?.abbr }); }}
            aria-label={m.states_index_detected_dismiss()}
            class="rounded-full p-3.5 text-ink-500 transition-colors hover:bg-paper-200 hover:text-ink-900"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-4 w-4" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
    {/if}
  </header>

  <!-- ── State cards ─────────────────────────────────────────────────────────── -->
  {#if filteredRows.length === 0}
    <div class="mt-8 rounded-lg border border-paper-200 bg-paper-50 px-6 py-12 text-center">
      <p class="font-medium text-ink-700">{m.browse_no_results()}</p>
    </div>
  {/if}
  <div class="mt-8 space-y-4">
    {#each filteredRows as row (row.abbr)}
      {@const leePct = leePctLabel(row.localLeAgencies, row.localParticipating)}
      <article
        id={`state-${row.abbr}`}
        class="scroll-mt-24 rounded-lg border border-paper-200 bg-paper-50 p-5 shadow-sm transition duration-300 sm:p-6"
        style={justJumped === row.abbr ? "border-color: #C87899; box-shadow: 0 0 0 2px #C87899;" : ""}
      >
        <!-- Topline header: the whole row goes to the state page. -->
        <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
        <div
          class="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1"
          on:click={(e) => {
            if (e.target instanceof Element && e.target.closest("a, button")) return;
            if (window.getSelection()?.toString()) return;
            goto(localizeHref(`/state/${row.abbr.toLowerCase()}`));
          }}
        >
          <h2 class="font-serif text-lg font-bold sm:text-xl">
            <a
              href={localizeHref(`/state/${row.abbr.toLowerCase()}`)}
              class="text-ink-900 no-underline hover:underline"
              aria-label={m.states_index_open_state({ state: row.stateName })}
            >{row.stateName}</a>
          </h2>
          <div class="flex w-full flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-700 sm:ml-auto sm:w-auto">
            {#if SHOW_LEGISLATION_STANCE && row.legislation}
              <LegislationBadge legislation={row.legislation} />
            {/if}
            {#each MODEL_ORDER as model}
              {#if row.modelCounts[model]}
                <span class="flex items-center gap-1.5">
                  <span class="inline-block h-2 w-2 rounded-[1px]" style="background: {MODEL_COLORS[model]};"></span>
                  <span class="font-semibold text-ink-900">{row.modelCounts[model]}</span>
                  {MODEL_SHORT[model]}
                </span>
              {/if}
            {/each}
          </div>
        </div>

        <!-- The topline figures as one sentence. -->
        <p class="mt-2 text-sm text-ink-700">{#each dekParts(row, leePct) as part}{#if part.bold}<b class="font-semibold text-ink-900">{part.text}</b>{:else}{part.text}{/if}{/each}</p>

        <!-- The quick take beside the map: TL;DR on the left (wider, ~2/3), the
             state map on the right. Stacks on mobile. The full summary lives on
             the state page; "Read more" goes there. -->
        <div class="mt-4 sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] sm:items-start sm:gap-10">
          <div class="min-w-0">
            {#if row.news}
              <!-- Who wrote the summary, ahead of it. -->
              <p class="mb-2 text-xs italic text-ink-500">
                {m.news_generated_with()}
                <a
                  href="https://promptql.io"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="underline decoration-paper-200 underline-offset-2 hover:text-ink-700"
                >{m.news_ai_promptql()}</a>
              </p>
              <div class="news-prose news-tldr max-w-prose"><Gloss text={row.news.tldr_html} html={true} /></div>
            {:else}
              <p class="text-sm italic text-ink-500">{m.states_index_no_summary()}</p>
            {/if}
          </div>
          <div class="mt-4 aspect-[3/2] w-full sm:mt-0">
            <img
              src="/data/state-maps/{row.abbr.toLowerCase()}.svg"
              alt={m.states_index_map_aria({ state: row.stateName })}
              loading="lazy"
              decoding="async"
              class="block h-full w-full object-contain"
            />
          </div>
        </div>

        <!-- "Read more" goes to the state's own page, where the full summary, chart
             and agency list live. With a summary it lands on #news, which the state
             page opens and scrolls to; without one, the top of the page. -->
        <div class="mt-5 flex items-center gap-3">
          <span class="h-px flex-1 bg-paper-200" aria-hidden="true"></span>
          <a
            href={localizeHref(`/state/${row.abbr.toLowerCase()}${row.news?.body_html ? "#news" : ""}`)}
            class="news-toggle no-underline"
            on:click={() => track("states_index_read_more", { state: row.abbr })}
          >
            {m.states_index_read_more()} <span aria-hidden="true">→</span>
          </a>
          <span class="h-px flex-1 bg-paper-200" aria-hidden="true"></span>
        </div>
      </article>
    {/each}
  </div>
</main>
