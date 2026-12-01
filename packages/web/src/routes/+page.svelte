<script lang="ts">
  import type { PageData } from "./$types";
  import { MODEL_COLORS, MODEL_TEXT_COLORS, MODEL_DARK_COLORS, MODEL_SLUG, MODEL_ORDER, MODEL_SHORT, MODEL_MINI, modelChipStyle } from "$lib/colors";
  import { STATE_NAMES, TERRITORIES } from "$lib/states";
  import { slide } from "svelte/transition";
  import { prefersReducedMotion } from "$lib/reducedMotion";
  import NationalMap from "$lib/components/NationalMap.svelte";
  import MapTimelineScrubber from "$lib/components/MapTimelineScrubber.svelte";
  import TrendCharts from "$lib/components/TrendCharts.svelte";
  import ModelLink from "$lib/components/ModelLink.svelte";
  import { browser } from "$app/environment";
  import { onMount } from "svelte";
  import { tweened } from "svelte/motion";
  import { cubicOut } from "svelte/easing";
  import { getLocale } from "$lib/paraglide/runtime";
  import { localizeHref } from "$lib/localizeHref";
  import { activeCountAt, coveredPopAt, overlayMonthLabel, TIMELINE_START_IDX } from "$lib/timelineCursor";
  import { loadMapPoints, loadTerminatedPoints } from "$lib/mapPoints";
  import type { MapPoint, TerminatedPoint } from "$lib/homeData.types";
  import { m } from "$lib/paraglide/messages.js";
  import Gloss from "$lib/components/Gloss.svelte";
  import { ogImage } from "$lib/ogImage";
  import { getCachedGeo } from "$lib/geo";

  export let data: PageData;

  const siteUrl = import.meta.env.PUBLIC_SITE_URL ?? "https://287g.recoveredfactory.net";
  const homeUrl = siteUrl + localizeHref("/").replace(/\/$/, "");
  const title = m.home_meta_title();
  $: description = data.agencyCountUnique > 0
    ? m.home_meta_description_with_count({ count: intFmt.format(data.agencyCountUnique) })
    : m.home_meta_description_no_data();

  const localeTag = getLocale() === "es" ? "es-MX" : "en-US";
  const intFmt = new Intl.NumberFormat(localeTag);
  const dateFmt = new Intl.DateTimeFormat(localeTag, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
  const leadDateFmt = new Intl.DateTimeFormat(localeTag, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
  const popFmt = new Intl.NumberFormat(localeTag, { notation: "compact", maximumFractionDigits: 1 });
  const shortDateFmt = new Intl.DateTimeFormat(localeTag, { month: "short", day: "numeric", timeZone: "UTC" });
  // Overlay-only: round to the nearest million. The tweened value updates
  // many times per second; one-decimal precision makes the trailing digit
  // flicker. Whole-million steps still feel like a counter ticking up.
  const popFmtOverlay = new Intl.NumberFormat(localeTag, { notation: "compact", maximumFractionDigits: 0 });

  // ── Timeline cursor (experimental, #76) ────────────────────────────────────
  // Continuous fractional-month index relative to Jan 2025 (idx 0). The map
  // fades and pops each dot in as the cursor passes its signing date. The
  // animation begins Dec 18 2024 (TIMELINE_START_IDX) — the most recent pre-2025
  // archived snapshot (#169), a clean pre-Trump baseline. The ORI-deduped
  // derivations and the at-cursor counts live in $lib/timelineCursor so the
  // /video/national route shares them verbatim and the numbers can't diverge.
  // The server builds the model (#308).
  $: model = data.timeline;
  $: todayIdx = model.todayIdx;
  $: maxIdx = model.maxIdx;
  const minIdx = TIMELINE_START_IDX;
  // cursorIdx stays a plain assignable var (not a `$:` derivation): the scrubber
  // below binds it, and scripts/bake-map-video.mjs drives it frame-by-frame via
  // window.__setCursor for the growth-animation video bake.
  let cursorIdx = NaN;
  $: if (Number.isNaN(cursorIdx) && Number.isFinite(maxIdx)) cursorIdx = maxIdx;
  // Net active at the cursor, and local pop covered.
  $: countAtCursor = activeCountAt(model, cursorIdx);
  $: popAtCursor = coveredPopAt(model, cursorIdx);

  // Big number overlay on the map. Always visible — readers always see the
  // live count. Smooth tween catches up with easing so the digits feel like
  // they're ticking up rather than slamming on each keystroke.
  let timelinePlaying = false;
  // The video bake (scripts/bake-map-video.mjs) frame-steps the cursor and
  // screenshots each frame after a tiny delay. The 280ms count tween never
  // settles in that window, so the baked counter lags the map (it visibly
  // winds up from a low number). When the bake hook drives the cursor it sets
  // this flag so each frame's count snaps to the true value for its cursor.
  let bakeInstant = false;
  const displayedCount = tweened(0, { duration: 280, easing: cubicOut });
  const displayedPop = tweened(0, { duration: 280, easing: cubicOut });
  $: displayedCount.set(countAtCursor, bakeInstant ? { duration: 0 } : undefined);
  $: displayedPop.set(popAtCursor, bakeInstant ? { duration: 0 } : undefined);

  // The count card is a tap target: it restarts the sweep from the start so
  // readers can replay it without scrolling to the scrubber.
  let scrubberRef: { restart: () => void } | null = null;
  const restartTimeline = () => scrubberRef?.restart();

  // Month label for the overlay's date ticker.
  $: overlayDateLabel = overlayMonthLabel(
    cursorIdx,
    todayIdx,
    localeTag,
  );

  // Highlighted/zoomed state on the map — set by the geo "Zoom to my state"
  // button or a shared ?states= link. No longer paired with a browse/filter
  // UI (that's /states now); this is purely the map's own state.
  let selectedStates: Set<string> = new Set();

  const ALL_MODELS = MODEL_ORDER;

  // ── URL state persistence ──────────────────────────────────────────────────
  let urlSyncTimer: ReturnType<typeof setTimeout>;
  let mounted = false;
  let detectedState: string | null = null;

  // States with at least one agreement of ANY kind (local or state-level).
  // The "no 287(g)" callout keys off this, NOT stateMeta.participating —
  // that field counts only local (County/Municipality) agencies, so a state
  // like MA whose only agreement is state-level (Dept. of Corrections) has
  // participating===0 yet is very much not 287(g)-free. See #138.
  $: statesWithAnyAgreement = new Set(Object.keys(data.stateCounts));

  // Top-of-page summary strip — moved here from /explore (the "most active
  // this month" panel it replaced read as needless per feedback).
  //
  // "Participating agencies" and "Population covered" reuse the exact same
  // ORI-deduped math as the map's own count-overlay (activeCountAt/
  // coveredPopAt against `model`, the same TimelineModel the map builds) —
  // NOT a raw agency count or stateMeta's population_served, which used
  // to disagree with the map's numbers on this same page (a raw, non-deduped
  // agency count and a different population source entirely). Evaluated at
  // model.maxIdx specifically, not the live `cursorIdx`, so the strip always
  // shows the true current total and doesn't wobble if someone scrubs the
  // timeline elsewhere on the page.
  $: statesWithAgencies = Object.keys(data.stateCounts).filter((s) => !TERRITORIES.has(s)).length;
  $: totalAgencies = activeCountAt(model, model.maxIdx);
  $: nationalPopulationServed = coveredPopAt(model, model.maxIdx) || null;
  $: nationalLocalPopulation = Object.values(data.stateMeta).reduce((sum, s) => sum + (s.state_local_population ?? 0), 0) || null;

  // Top states by NEW agreements in the trailing 30 days (built on the server).
  $: topStatesByAgencyCount = data.topStates;
  // The top five show; the rest of the states with a signing in the window
  // unfurl on request (#349).
  const TOP_STATES_SHOWN = 5;
  let showAllTopStates = false;
  $: visibleTopStates = showAllTopStates ? topStatesByAgencyCount : topStatesByAgencyCount.slice(0, TOP_STATES_SHOWN);

  // The map's dots come from cached files shared with the state and agency maps
  // (#308). It mounts once they're in, so its first idle (window.__mapReady,
  // which the OG and video bakes wait on) already has every dot.
  let mapPoints: { agencies: MapPoint[]; terminated: TerminatedPoint[] } | null = null;
  // Which row is open — one at a time, click to toggle.
  let expandedTopState: string | null = null;

  const track = (event: string, props?: Record<string, unknown>) => {
    if (typeof window === "undefined") return;
    const w = window as unknown as { umami?: { track?: (e: string, d?: Record<string, unknown>) => void } };
    w.umami?.track?.(event, props);
  };
  const toggleTopState = (abbr: string) => {
    const opening = expandedTopState !== abbr;
    expandedTopState = opening ? abbr : null;
    if (opening) track("home_leaderboard_expand", { state: abbr });
  };
  const toggleAllTopStates = () => {
    showAllTopStates = !showAllTopStates;
    if (showAllTopStates) {
      track("home_leaderboard_show_all", { states: topStatesByAgencyCount.length });
    } else if (expandedTopState && !topStatesByAgencyCount.slice(0, TOP_STATES_SHOWN).some((s) => s.abbr === expandedTopState)) {
      expandedTopState = null;
    }
  };

  // How far readers get and what they touch (#349). Section views and the
  // timeline fire at most once per page view, so the event count stays small.
  const trackedOnce = new Set<string>();
  const trackOnce = (event: string, props?: Record<string, unknown>) => {
    const key = `${event} ${JSON.stringify(props ?? {})}`;
    if (trackedOnce.has(key)) return;
    trackedOnce.add(key);
    track(event, props);
  };
  // The count card's replay sets `playing` too; both count as a play.
  $: if (timelinePlaying) trackOnce("home_map_timeline_play");
  const onScrub = (e: Event) => {
    if ((e.target as HTMLElement).matches('input[type="range"]')) trackOnce("home_map_scrub");
  };
  const onChartChange = (e: Event) => {
    const target = e.target as HTMLElement;
    if (target instanceof HTMLSelectElement) track("home_chart_state_select", { state: target.value || "US" });
  };
  onMount(() => {
    // A section counts as seen once most of it, or half the screen's worth of it, is in view.
    const seen = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          if (e.intersectionRatio < 0.4 && e.intersectionRect.height < window.innerHeight * 0.5) continue;
          trackOnce("home_section_view", { section: (e.target as HTMLElement).dataset.homeSection });
          seen.unobserve(e.target);
        }
      },
      { threshold: [0.1, 0.25, 0.4] },
    );
    document.querySelectorAll<HTMLElement>("[data-home-section]").forEach((el) => seen.observe(el));
    return () => seen.disconnect();
  });

  // Geo-aware participation callout. Renders once client-side geo resolves.
  // FL gets a distinct message because SB 168 (2019) mandates 287(g)
  // cooperation — its high coverage isn't comparable to voluntary states.
  $: userStateCallout = (() => {
    if (!detectedState) return null;
    const stateName = STATE_NAMES[detectedState];
    const meta = data.stateMeta[detectedState];
    if (!stateName || !meta || !meta.local_le_agencies) return null;
    // Every navigable state now has a /state/<abbr> page — participating or not —
    // so link the name in both the "has agreements" and the "none" callout. (meta
    // exists only for the 50 states + DC, so detectedState here is always navigable.)
    const stateHref = localizeHref(`/state/${detectedState.toLowerCase()}`);
    const linkedState = `<a href="${stateHref}" class="font-bold underline underline-offset-2 decoration-[#BE6079] hover:text-ink-900">${stateName}</a>`;
    if (!statesWithAnyAgreement.has(detectedState)) {
      return m.home_hero_state_callout_none({ state: linkedState });
    }
    const agencyPct = Math.round((meta.participating / meta.local_le_agencies) * 100);
    const popPct = meta.state_local_population > 0
      ? Math.round((meta.population_served / meta.state_local_population) * 100)
      : 0;
    if (detectedState === "FL") {
      return m.home_hero_state_callout_fl({
        state: linkedState,
        agency_pct: agencyPct,
        pop_pct: popPct,
      });
    }
    return m.home_hero_state_callout_standard({
      state: linkedState,
      agency_pct: agencyPct,
      pop_pct: popPct,
    });
  })();

  function scheduleUrlSync() {
    if (!browser) return;
    clearTimeout(urlSyncTimer);
    urlSyncTimer = setTimeout(() => {
      const params = new URLSearchParams();
      if (selectedStates.size > 0) params.set("states", [...selectedStates].join(","));
      const qs = params.toString();
      history.replaceState(history.state, "", qs ? `?${qs}` : location.pathname);
    }, 300);
  }

  // Only sync URL for user-initiated changes after mount. Initial-state setup
  // (URL params, geo default) runs inside onMount and intentionally skips sync.
  $: { selectedStates;
    if (mounted) scheduleUrlSync();
  }

  onMount(async () => {
    Promise.all([
      loadMapPoints(),
      // Departures only show while the timeline is scrubbed, so the map doesn't
      // wait on them: a failed fetch mounts it without the fade-outs.
      loadTerminatedPoints().catch((e) => {
        console.error(e);
        return [];
      }),
    ]).then(([agencies, terminated]) => {
      mapPoints = { agencies, terminated };
    });

    const params = new URLSearchParams(location.search);
    // Support both ?states=TX,FL (new) and legacy ?state=TX
    const statesParam = params.get("states") ?? params.get("state");
    if (statesParam) selectedStates = new Set(statesParam.split(",").filter(Boolean));

    // Geo: detect the user's state for the hero callout (incl. the "no 287(g)
    // here" message for states with zero agreements) and the map's zoom
    // button. Gate on a valid state code, not on which states have agencies —
    // that would suppress the no-287(g) callout for the very states it's
    // meant for (e.g. IL). See #138.
    const geo = await getCachedGeo();
    if (geo.state && STATE_NAMES[geo.state]) {
      detectedState = geo.state;
    }

    mounted = true;

    // Hook for scripts/bake-map-video.mjs to drive cursorIdx deterministically
    // without racing the scrubber's rAF loop.
    (window as any).__setCursor = (idx: number) => { bakeInstant = true; cursorIdx = idx; };
    (window as any).__getTimelineBounds = () => ({ minIdx, maxIdx, todayIdx });
  });

  function modelDesc(model: string): { short: string; detail: string } {
    switch (model) {
      case "Jail Enforcement Model":
        return { short: m.model_jem_short(), detail: m.model_jem_detail() };
      case "Task Force Model":
        return { short: m.model_tfm_short(), detail: m.model_tfm_detail() };
      case "Warrant Service Officer":
        return { short: m.model_wso_short(), detail: m.model_wso_detail() };
      default:
        return { short: "", detail: "" };
    }
  }
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description} />
  <meta property="og:type" content="website" />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />
  <meta property="og:url" content={homeUrl} />
  <meta property="og:image" content={ogImage('home.png')} />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="twitter:card" content="summary_large_image" />
  <meta property="twitter:title" content={title} />
  <meta property="twitter:description" content={description} />
  <meta property="twitter:image" content={ogImage('home.png')} />
  {@html `<script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Dataset",
    name: "287(g) Agency Participation Database",
    description,
    url: siteUrl,
    license: "https://creativecommons.org/licenses/by/4.0/",
    creator: { "@type": "Organization", name: "287(g) Watch" },
  })}</` + `script>`}
</svelte:head>

<main id="main-content">

  <!-- ── Hero ───────────────────────────────────────────────────────────────
       Headline and lead only; the summary figures moved down beside the
       growth chart they total up (#349). -->
  <section class="border-b px-4 py-5 sm:px-6 sm:py-6" style="border-color: var(--color-paper-200); background: var(--color-paper-50);">
    <div class="mx-auto max-w-6xl">
      <div style="container-type: inline-size;">
        <!-- Two lines at every width, one phrase each (#349). On phones the size
             comes down until the longer phrase fits the column (EN line 1 is
             14.26 em; 14.9 leaves a margin), so it never breaks onto three;
             wider screens keep the display size. -->
        <h1
          class="font-black leading-[1.05] tracking-[-0.01em]"
          style="color: var(--color-ink-900); font-size: min(var(--text-display), 100cqi / 14.9);"
        >
          <span class="block" style="text-wrap: balance;">{m.home_hero_headline_line1()}</span>
          <span class="block" style="text-wrap: balance;">{m.home_hero_headline_line2()}</span>
        </h1>
        <p class="prose-editorial mt-3 text-[length:var(--text-body-lg)] !leading-snug sm:mt-4" style="text-wrap: pretty;">
          <Gloss text={data.snapshotDate ? m.home_hero_lead_dated({ date: leadDateFmt.format(new Date(data.snapshotDate)) }) : m.home_hero_lead()} />
        </p>

        {#if userStateCallout}
          <p class="mt-3 max-w-2xl border-l-4 border-[#BE6079] bg-rose-50/40 px-3 py-2 text-sm" style="color: var(--color-ink-700);">
            <Gloss text={userStateCallout} html={true} />
          </p>
        {/if}

      </div>
    </div>
  </section>

  <!-- ── National trend charts (experimental, #162) ─────────────────────────
       First after the hero (#349): the growth is the story, then where it's
       happening, then the map, then what the three models mean. The summary
       figures are the totals the chart arrives at, so they sit with it: a
       row above the chart on phones (where the hero's used to be), a column
       beside it on wide screens. -->
  <section data-home-section="chart" on:change={onChartChange} class="border-b px-4 py-5 sm:px-6 sm:py-8" style="border-color: var(--color-paper-200); background: var(--color-paper-50);">
    <div class="mx-auto grid max-w-6xl gap-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-10">
      <div class="border-b pb-5 lg:col-start-2 lg:row-start-1 lg:border-b-0 lg:border-l lg:pb-0 lg:pl-10 lg:pt-1" style="border-color: var(--color-paper-200);">
        <dl class="grid grid-cols-3 items-end gap-x-4 lg:grid-cols-1 lg:gap-y-5">
          <div>
            <dt class="stat-label text-ink-700">{m.browse_stat_states()}</dt>
            <dd class="mt-1 flex items-baseline gap-1 font-mono text-xl font-bold sm:text-2xl tabular-nums" style="color: var(--color-ink-900);">
              {intFmt.format(statesWithAgencies)}
            </dd>
          </div>
          <div>
            <dt class="stat-label text-ink-700">{m.browse_stat_agencies()}</dt>
            <dd class="mt-1 flex items-baseline gap-1 font-mono text-xl font-bold sm:text-2xl tabular-nums" style="color: var(--color-ink-900);">
              {intFmt.format(totalAgencies)}
            </dd>
          </div>
          {#if nationalPopulationServed}
            <div>
              <dt class="stat-label text-ink-700">{m.browse_stat_population()}</dt>
              <dd class="mt-1 flex items-baseline gap-1 font-mono text-xl font-bold sm:text-2xl tabular-nums" style="color: var(--color-ink-900);">
                {popFmt.format(nationalPopulationServed)}
                {#if nationalLocalPopulation}<span class="text-sm font-semibold" style="color: var(--color-ink-700);">/{popFmtOverlay.format(nationalLocalPopulation)}</span>{/if}
              </dd>
            </div>
          {/if}
        </dl>
      </div>
      <div class="min-w-0 lg:col-start-1 lg:row-start-1">
        <TrendCharts embedded stateCounts={data.stateCounts} trendMonths={data.trendMonths} trend={data.trend} />
      </div>
    </div>
  </section>

  <!-- ── Top states by new agencies, last 30 days ────────────────────────────
       A rolling recent-activity leaderboard rather than the all-time count
       (that lives on /states). -->
  <section data-home-section="leaderboard" class="border-b px-4 py-5 sm:px-6 sm:py-6" style="border-color: var(--color-paper-200); background: var(--color-paper-50);">
    <div class="mx-auto max-w-6xl">
    <div class="flex flex-col gap-1">
      <h2 class="font-serif text-[length:var(--text-h2)] font-bold leading-tight" style="color: var(--color-ink-900);">{m.browse_top_states_heading()}</h2>
      <div class="flex flex-wrap gap-x-5 gap-y-1 text-sm font-semibold">
        <a
          href={localizeHref("/states")}
          class="no-underline hover:underline"
          style="color: var(--color-ink-900);"
        >{m.home_recent_browse_all()} →</a>
        <a
          href={localizeHref("/timeline")}
          class="no-underline hover:underline"
          style="color: var(--color-ink-700);"
        >{m.home_recent_see_timeline()} →</a>
      </div>
    </div>

    {#if topStatesByAgencyCount.length === 0}
      <p class="mt-6 rounded-lg border px-4 py-6 text-center text-sm" style="border-color: var(--color-paper-200); color: var(--color-ink-700);">
        {m.leaderboard_no_recent_agencies()}
      </p>
    {:else}
    <div class="mt-3 overflow-hidden rounded-lg border" style="border-color: var(--color-paper-200);">
    <ol id="top-states-list" class="divide-y">
      {#each visibleTopStates as row, i (row.abbr)}
        {@const expanded = expandedTopState === row.abbr}
        {@const stateName = STATE_NAMES[row.abbr] ?? row.abbr}
        <!-- Only the rows past the top five slide (in on "show all", out on "show fewer"). -->
        <li
          style="border-color: var(--color-paper-100); background: var(--color-paper-50);"
          transition:slide={{ duration: i < TOP_STATES_SHOWN || $prefersReducedMotion ? 0 : 220, easing: cubicOut }}
        >
          <div class="flex items-center gap-x-3 px-4 py-1 sm:px-5">
            <span class="w-6 shrink-0 font-mono text-xs tabular-nums" style="color: var(--color-ink-700);">{i + 1}</span>
            <!-- The name is the toggle; the count stays a link, so the state
                 page is one tap away whether the row is open or closed. -->
            <button
              type="button"
              on:click={() => toggleTopState(row.abbr)}
              aria-expanded={expanded}
              aria-controls={`recent-${row.abbr}`}
              aria-label={m.home_top_states_breakdown_toggle({ state: stateName })}
              class="-my-1 flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded bg-transparent py-1 text-left transition-colors hover:bg-paper-100"
            >
              <svg
                viewBox="0 0 20 20"
                fill="currentColor"
                class="h-3 w-3 shrink-0 transition-transform"
                style="color: var(--color-ink-700); transform: rotate({expanded ? 90 : 0}deg);"
                aria-hidden="true"
              ><path d="M6 4l8 6-8 6V4z" /></svg>
              <span class="min-w-0 flex-1 truncate text-sm font-semibold" style="color: var(--color-ink-900);">{stateName}</span>
            </button>
            <a
              href={localizeHref(`/state/${row.abbr.toLowerCase()}`)}
              class="-my-1 flex min-h-11 shrink-0 items-center font-mono text-xs tabular-nums no-underline hover:underline"
              style="color: var(--color-ink-700);"
            >{intFmt.format(row.agencyCount)} {row.agencyCount === 1 ? m.leaderboard_unit_new_agency_one() : m.leaderboard_unit_new_agency_other()}</a>
          </div>
          {#if expanded}
            <div
              id={`recent-${row.abbr}`}
              class="border-t"
              style="border-color: var(--color-paper-100);"
              transition:slide={{ duration: $prefersReducedMotion ? 0 : 220, easing: cubicOut }}
            >
              <!-- The agencies that signed, as a plain table: newest first, then largest. -->
              <table class="w-full table-fixed text-sm" aria-label={m.home_recent_list_label({ state: stateName })}>
                <colgroup>
                  <col />
                  <col class="w-14 sm:w-24" />
                  <col class="w-12 sm:w-24" />
                  <col class="w-20 sm:w-32" />
                </colgroup>
                <thead>
                  <tr class="border-b text-left text-xs font-bold uppercase tracking-wider" style="border-color: var(--color-paper-200); color: var(--color-ink-700);">
                    <th class="py-2 pl-4 pr-2 font-bold sm:pl-5">{m.home_recent_th_agency()}</th>
                    <th class="px-2 py-2 font-bold">{m.home_recent_th_date()}</th>
                    <th class="px-2 py-2 text-right font-bold">{m.home_recent_th_officers()}</th>
                    <th class="py-2 pl-2 pr-4 font-bold sm:pr-5">{m.home_recent_th_type()}</th>
                  </tr>
                </thead>
                <tbody>
                  {#each row.recent as agency (agency.slug)}
                    <tr class="border-b last:border-b-0 hover:bg-paper-100" style="border-color: var(--color-paper-100); color: var(--color-ink-700);">
                      <td class="py-2 pl-4 pr-2 sm:pl-5">
                        <a
                          href={localizeHref(`/agency/${agency.slug}`)}
                          on:click={() => track("home_leaderboard_agency_click", { state: row.abbr, slug: agency.slug })}
                          class="font-normal no-underline hover:underline"
                          style="color: var(--color-ink-900);"
                        >{agency.name}</a>
                      </td>
                      <td class="whitespace-nowrap px-2 py-2 tabular-nums"><time datetime={agency.signedDate}>{shortDateFmt.format(new Date(agency.signedDate))}</time></td>
                      <td class="px-2 py-2 text-right tabular-nums">{agency.officers === null ? "—" : intFmt.format(agency.officers)}</td>
                      <td class="py-2 pl-2 pr-4 sm:pr-5">
                        <span class="flex flex-wrap gap-1">
                          {#each MODEL_ORDER as model}
                            {#if agency.models.includes(model)}
                              <span class="inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-semibold" style={modelChipStyle(model)} title={MODEL_SHORT[model] ?? model}>{MODEL_MINI[model]}</span>
                            {/if}
                          {/each}
                        </span>
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
              <a
                href={localizeHref(`/state/${row.abbr.toLowerCase()}`)}
                class="flex min-h-11 items-center justify-end border-t px-4 text-xs font-semibold uppercase tracking-wider no-underline hover:underline sm:px-5"
                style="border-color: var(--color-paper-200); background: var(--color-paper-100); color: var(--color-ink-700);"
              >{m.home_recent_state_page({ state: stateName })} →</a>
            </div>
          {/if}
        </li>
      {/each}
    </ol>
    {#if topStatesByAgencyCount.length > TOP_STATES_SHOWN}
      <button
        type="button"
        on:click={toggleAllTopStates}
        aria-expanded={showAllTopStates}
        aria-controls="top-states-list"
        class="flex min-h-11 w-full items-center justify-center gap-2 border-t px-4 text-xs font-semibold uppercase tracking-wider transition-colors hover:bg-paper-200 sm:px-5"
        style="border-color: var(--color-paper-200); background: var(--color-paper-100); color: var(--color-ink-700);"
      >
        {showAllTopStates ? m.home_recent_show_fewer() : m.home_recent_show_all({ count: intFmt.format(topStatesByAgencyCount.length) })}
        <svg
          viewBox="0 0 20 20"
          fill="currentColor"
          class="h-3 w-3 shrink-0 transition-transform"
          style="transform: rotate({showAllTopStates ? -90 : 90}deg);"
          aria-hidden="true"
        ><path d="M6 4l8 6-8 6V4z" /></svg>
      </button>
    {/if}
    </div>
    {/if}
    </div>
  </section>

  <!-- ── Map ──────────────────────────────────────────────────────────────── -->
  <section data-home-section="map" class="border-b pt-5 sm:pt-6" style="border-color: var(--color-paper-200); background: var(--color-paper-100);">
    <div class="px-4 sm:px-6"><div class="mx-auto max-w-6xl">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
        <div>
          <h2 class="font-serif text-[length:var(--text-h2)] font-bold leading-tight" style="color: var(--color-ink-900);">
            {m.home_map_heading()}
          </h2>
          <p class="mt-1 text-xs sm:text-sm" style="color: var(--color-ink-700);">
            {m.home_map_subhead()}
          </p>
          <p class="mt-1 text-xs sm:text-sm" style="color: var(--color-ink-700);">
            {m.home_map_size_note()}
          </p>
        </div>
        <!-- Legend -->
        <div class="flex flex-col items-start gap-2 sm:items-end">
          <div class="flex flex-wrap items-center gap-x-4 gap-y-2 sm:gap-x-6">
            {#each MODEL_ORDER as full}
              <span class="flex items-center gap-1.5 text-xs sm:text-sm" style="color: var(--color-ink-700);">
                <span
                  class="inline-block h-2.5 w-2.5 rounded-[2px] sm:h-3 sm:w-3"
                  style="background: {MODEL_COLORS[full]};"
                ></span>
                <ModelLink model={full} />
              </span>
            {/each}
          </div>
          <div class="flex items-center gap-3 text-xs sm:text-sm" style="color: var(--color-ink-700);">
            <span class="flex items-center gap-1.5">
              <span
                class="inline-block h-[6px] w-[6px] rounded-full border border-white shadow-sm"
                style="background: var(--color-ink-500);"
                aria-hidden="true"
              ></span>
              10
            </span>
            <span class="flex items-center gap-1.5">
              <span
                class="inline-block h-[20px] w-[20px] rounded-full border border-white shadow-sm"
                style="background: var(--color-ink-500);"
                aria-hidden="true"
              ></span>
              1,000+ {m.home_map_size_legend_label()}
            </span>
          </div>
        </div>
      </div>

    </div></div>

    <!-- Map: full-bleed so the country breaks the column and reads at scale -->
    <div class="relative mt-4 h-[360px] overflow-hidden border-y shadow-sm sm:h-[560px] lg:h-[680px]" style="border-color: var(--color-paper-200);">
      {#if data.agencyCount === 0}
        <div class="flex h-full items-center justify-center" style="background: var(--color-paper-200); color: var(--color-ink-700);">
          <div class="px-6 text-center">
            <p class="font-medium" style="color: var(--color-ink-700);">{m.home_map_empty_title()}</p>
            <p class="mt-1 text-sm">{m.home_map_empty_subtitle()}</p>
          </div>
        </div>
      {:else}
        {#if mapPoints}
          <NationalMap
            agencies={mapPoints.agencies}
            terminatedAgencies={mapPoints.terminated}
            {selectedStates}
            {cursorIdx}
            onAgencyOpen={(slug) => track("home_map_agency_click", { slug })}
          />
        {/if}
        <div
          class="count-overlay pointer-events-none absolute inset-x-0 top-2 flex flex-col items-center sm:top-auto sm:bottom-4"
        >
          <button
            type="button"
            on:click={restartTimeline}
            class="count-card pointer-events-auto"
            aria-label={m.home_overlay_replay_aria()}
            title={m.home_overlay_replay_title()}
          >
            <div class="count-stats">
              <div class="count-stat">
                <div class="count-number">{intFmt.format(Math.round($displayedCount))}</div>
                <div class="count-label">{m.home_overlay_agencies_label()}</div>
              </div>
              <div class="count-divider" aria-hidden="true"></div>
              <div class="count-stat">
                <div class="count-number">{popFmtOverlay.format(Math.max(0, $displayedPop))}</div>
                <div class="count-label">{m.home_overlay_pop_label()}</div>
              </div>
            </div>
          </button>
          <div class="count-date">{overlayDateLabel}</div>
        </div>
      {/if}
    </div>
    {#if data.agencyCount > 0 && Number.isFinite(maxIdx)}
      <div style="background: var(--color-paper-50);">
        <div class="mx-auto max-w-6xl" on:input={onScrub}>
          <MapTimelineScrubber bind:this={scrubberRef} {minIdx} {maxIdx} labelMaxIdx={todayIdx} bind:cursorIdx bind:playing={timelinePlaying} {countAtCursor} />
          <div class="px-4 pb-4 text-[11px] italic leading-snug sm:px-6 sm:text-xs" style="color: var(--color-ink-700);">
            <p>{m.home_map_boundaries_note()}</p>
            <p class="mt-1">
              <a
                href="https://github.com/appelson/Tracking_287g"
                target="_blank"
                rel="noreferrer"
                class="underline"
                style="color: var(--color-ink-700);"
              >{m.home_map_download()} ↗</a>
            </p>
          </div>
        </div>
      </div>
    {/if}
    <!-- Below the map: free download / licensing page (not in nav) -->
    <div class="border-t px-4 py-3 text-center sm:px-6" style="border-color: var(--color-paper-200); background: var(--color-paper-100);">
      <a
        href={localizeHref("/downloads")}
        class="text-sm font-semibold underline-offset-2 hover:underline"
        style="color: var(--color-ink-700);"
      >{m.home_map_use_cta()}</a>
    </div>
  </section>

  <!-- ── What each model authorizes ───────────────────────────────────────── -->
  <section data-home-section="definitions" class="border-b px-4 py-5 sm:px-6 sm:py-6" style="border-color: var(--color-paper-200); background: var(--color-paper-50);">
    <div class="mx-auto max-w-6xl">
      <h2 class="font-serif text-[length:var(--text-h2)] font-bold leading-tight" style="color: var(--color-ink-900);">
        {m.home_models_heading()}
      </h2>
      <div class="mt-4 grid items-stretch gap-4 sm:grid-cols-3">
        {#each ALL_MODELS as model}
          {@const desc = modelDesc(model)}
          <a
            href={localizeHref(`/model/${MODEL_SLUG[model]}`)}
            on:click={() => track("home_definition_click", { model: MODEL_SLUG[model] })}
            class="group flex flex-col overflow-hidden border font-normal no-underline shadow-sm transition hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
            style="border-color: {MODEL_COLORS[model]};"
          >
            <div class="px-[1.1rem] py-[0.85rem]" style="background: {MODEL_COLORS[model]};">
              <h3
                class="font-serif text-base font-bold tracking-[0.01em]"
                style="color: {MODEL_TEXT_COLORS[model] ?? '#ffffff'};"
              >{MODEL_SHORT[model] ?? model}</h3>
            </div>
            <div class="flex flex-1 flex-col gap-3 px-[1.1rem] py-4" style="background: {MODEL_COLORS[model]}28;">
              <p class="text-sm leading-normal" style="color: var(--color-ink-700);">{@html desc.short}</p>
              <div class="mt-auto flex items-end justify-between gap-2">
                <span
                  class="text-sm font-semibold group-hover:underline"
                  style="color: {MODEL_DARK_COLORS[model] ?? '#334155'};"
                >{m.glossary_learn_more()} →</span>
                {#if data.modelCounts[model]}
                  <p
                    class="text-right font-mono text-xs"
                    style="color: var(--color-ink-700);"
                    title={data.snapshotDate ? m.home_as_of({ date: dateFmt.format(new Date(data.snapshotDate)) }) : undefined}
                  >{data.modelCounts[model] === 1 ? m.trend_count_agencies_one({ count: intFmt.format(data.modelCounts[model]) }) : m.trend_count_agencies_other({ count: intFmt.format(data.modelCounts[model]) })}</p>
                {/if}
              </div>
            </div>
          </a>
        {/each}
      </div>
    </div>
  </section>



</main>

<style>
  /* Big-number overlay on the map. Always visible. The card itself is a
     button — tapping it replays the growth animation from the start. */
  .count-overlay {
    transform: translateZ(0);
  }
  button.count-card {
    /* Reset native button chrome so the card looks like a card. */
    border: 0;
    font: inherit;
    color: inherit;
    text-align: inherit;
    cursor: pointer;
    display: inline-flex;
    flex-direction: column;
    align-items: stretch;
    /* Fixed width so the box doesn't widen as the count crosses
       thousands or the population step-jumps to a wider compact label. */
    width: 13rem;
    padding: 0.5rem 0.75rem 0.55rem;
    border-radius: 0.55rem;
    background: rgba(255, 255, 255, 0.92);
    backdrop-filter: blur(6px);
    -webkit-backdrop-filter: blur(6px);
    box-shadow:
      0 1px 3px rgba(36, 31, 22, 0.08),
      0 8px 22px rgba(36, 31, 22, 0.10);
    transition: background-color 180ms ease-out, transform 180ms ease-out;
  }
  @media (min-width: 640px) {
    button.count-card { width: 15rem; padding: 0.6rem 1rem 0.65rem; }
  }
  button.count-card:hover {
    background: #ffffff;
  }
  button.count-card:active {
    transform: scale(0.98);
  }
  button.count-card:focus-visible {
    outline: 2px solid var(--color-ink-700);
    outline-offset: 2px;
  }
  .count-date {
    margin-top: 0.4rem;
    text-align: center;
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-variant-numeric: tabular-nums;
    font-size: 0.65rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.2em;
    color: #ffffff;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.7);
  }
  @media (min-width: 640px) {
    .count-date { font-size: 0.72rem; }
  }
  .count-stats {
    display: flex;
    gap: 0.75rem;
    align-items: stretch;
  }
  @media (min-width: 640px) {
    .count-stats { gap: 1rem; }
  }
  .count-stat {
    flex: 1 1 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
  }
  .count-divider {
    width: 1px;
    background: rgba(36, 31, 22, 0.12);
    align-self: stretch;
  }
  .count-number {
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-variant-numeric: tabular-nums;
    font-weight: 800;
    font-size: 1.35rem;
    line-height: 1;
    color: var(--color-ink-900);
    letter-spacing: -0.02em;
  }
  @media (min-width: 640px) {
    .count-number { font-size: 1.7rem; }
  }
  .count-label {
    margin-top: 0.25rem;
    font-size: 0.55rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.14em;
    color: var(--color-ink-700);
    text-align: center;
    white-space: nowrap;
  }
  @media (min-width: 640px) {
    .count-label { font-size: 0.62rem; }
  }
</style>
