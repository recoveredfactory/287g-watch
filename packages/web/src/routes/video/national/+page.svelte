<script lang="ts">
  // ── /video/national — map + trend social-video composite (#167, #213) ───────
  // A fixed 1080×1920 (9:16) canvas, recomposed (#213) to put the most important
  // figures in the social-safe optical centre: the trend chart up top, a center
  // band (headline agencies number on the left + an animated stat stack on the
  // right, split by a central spine), and the national map as the bottom beat. A
  // title card (big TODAY number over a ghosted US map with today's dots)
  // dissolves into the run at the start. The bake script
  // (scripts/bake-map-trend-video.mjs) frame-steps it via window.__bake;
  // storyboard timing lives in $lib/video/storyboard so preview + bake agree.
  //
  // Visit /<locale>/video/national?preview for on-screen play/scrub controls
  // (excluded from the bake), with the 1080×1920 frame scaled to fit inside a
  // handset bezel so you can eyeball it without baking (VideoPreviewStage).
  import type { PageData } from "./$types";
  import { onMount } from "svelte";
  import { page } from "$app/stores";
  import { getLocale } from "$lib/paraglide/runtime";
  import { m } from "$lib/paraglide/messages.js";
  import NationalMap from "$lib/components/NationalMap.svelte";
  import VideoTrendChart from "$lib/components/VideoTrendChart.svelte";
  import VideoPreviewStage from "$lib/components/VideoPreviewStage.svelte";
  import {
    buildTimelineModel,
    activeCountAt,
    coveredPopAt,
    overlayExactDate,
    signedIdx,
  } from "$lib/timelineCursor";
  import { monthsToIdx, interpAt } from "$lib/trendSample";
  import { frameState, sceneLabel, TOTAL_SECONDS } from "$lib/video/storyboard";

  export let data: PageData;

  const intFmt = new Intl.NumberFormat();
  // Always one decimal (e.g. "5.0M", "48.4M") so the figure doesn't change width
  // as it crosses whole numbers during the run — a bare "5M" vs "5.1M" made the
  // secondary line jump horizontally.
  const popFmt = new Intl.NumberFormat(undefined, { notation: "compact", minimumFractionDigits: 1, maximumFractionDigits: 1 });
  $: localeTag = getLocale() === "es" ? "es-MX" : "en-US";

  // Cursor-independent timeline derivations. Anchor the end to the data's
  // snapshot date, NOT wall-clock today — the clip is a dated artifact and
  // shouldn't imply data we don't have (the roster is "as of" the snapshot).
  // Falls back to now if there's no snapshot date.
  $: refDate = data.snapshotDate ? new Date(data.snapshotDate) : new Date();
  $: model = buildTimelineModel(data.agencies, data.terminatedAgencies, refDate);
  $: minIdx = model.minIdx;
  $: maxIdx = model.maxIdx;
  $: todayIdx = model.todayIdx;

  // Visual state, driven by the storyboard. Defaults are the "today" hold, so a
  // plain visit (no ?preview, not baking) shows the composed present-day frame.
  let cursorIdx = NaN;
  $: if (Number.isNaN(cursorIdx) && Number.isFinite(maxIdx)) cursorIdx = maxIdx;
  let veilOpacity = 0;
  // Title-card opacity (storyboard-driven). 0 on a plain visit so the page shows
  // the composite at today, not the card.
  let titleOpacity = 0;

  $: countAtCursor = activeCountAt(model, cursorIdx);
  $: popAtCursor = coveredPopAt(model, cursorIdx);
  $: exactDate = Number.isFinite(cursorIdx) ? overlayExactDate(cursorIdx, todayIdx, localeTag) : "";
  // The title card always shows the TODAY headline number, independent of the
  // cursor — the composite behind it snaps back to the Dec 2024 start under the
  // card's opaque cover, so the card mustn't follow that snap.
  $: heroToday = Number.isFinite(maxIdx) ? activeCountAt(model, maxIdx) : 0;

  // Total active agreements at the cursor = sum of the national model series,
  // interpolated the same way the chart's labels are (shared $lib/trendSample),
  // so the counter and the chart agree. Agreements ≥ agencies (multi-model).
  $: trendIdx = monthsToIdx(data.trendMonths);
  $: nat = data.trend[""] ?? { jail: [], taskforce: [], wso: [] };
  $: agreementsAtCursor =
    interpAt(nat.jail, trendIdx, cursorIdx) +
    interpAt(nat.taskforce, trendIdx, cursorIdx) +
    interpAt(nat.wso, trendIdx, cursorIdx);

  // Distinct U.S. STATES with an active agency at the cursor — earliest signing
  // per state, counted in as the cursor passes it. Territories (Guam, N.
  // Mariana, etc.) are excluded from the count and called out in a footnote.
  const TERRITORY_CODES = new Set(["GU", "MP", "PR", "VI", "AS"]);
  $: earliestByState = (() => {
    const m: Record<string, number> = {};
    for (const a of data.agencies) {
      if (!a.state || TERRITORY_CODES.has(a.state)) continue;
      const idx = signedIdx(a.signed_date);
      if (!(a.state in m) || idx < m[a.state]) m[a.state] = idx;
    }
    return m;
  })();
  $: statesAtCursor = Object.values(earliestByState).filter((idx) => idx <= cursorIdx).length;

  // Watermark data-freshness stamp (falls back to nothing if no snapshot).
  $: asOf = data.snapshotDate
    ? new Intl.DateTimeFormat(localeTag, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(data.snapshotDate))
    : "";

  // Apply the full visual state for a clip-time (seconds). Count/date recompute
  // synchronously from cursorIdx — no tween, so a frame-stepped bake never lags.
  function applyFrame(timeSeconds: number) {
    const fs = frameState(timeSeconds, minIdx, maxIdx);
    cursorIdx = fs.cursorIdx;
    veilOpacity = fs.veilOpacity;
    titleOpacity = fs.titleOpacity;
  }

  // Bake hook: the script waits on ready(), reads bounds(), then seek()s each
  // frame. chartW>0 means VideoTrendChart has measured (its viewBox is width-driven).
  let chartW = 0;
  // The composite renders TWO maps — the running map and the title-card backdrop
  // — so the bake must wait for both to settle. Count readies rather than leaning
  // on the single window.__mapReady global (which either map sets).
  let mapsReady = 0;
  const MAPS_EXPECTED = 2;
  const onMapReady = () => (mapsReady += 1);
  onMount(() => {
    (window as any).__bake = {
      ready: () =>
        mapsReady >= MAPS_EXPECTED && chartW > 0 && Number.isFinite(maxIdx),
      bounds: () => ({ minIdx, maxIdx, totalSeconds: TOTAL_SECONDS }),
      seek: (timeSeconds: number) => applyFrame(timeSeconds),
    };
    return () => {
      delete (window as any).__bake;
    };
  });

  // ── ?preview: the shared phone stage and controls (never in the bake) ──────
  // The stage owns play/scrub and binds the storyboard time; render it here.
  $: previewMode = $page.url.searchParams.has("preview");
  let t = 0; // storyboard time, seconds
  $: if (previewMode) applyFrame(t);
</script>

<svelte:head>
  <title>287(g) Watch — national video frame</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<VideoPreviewStage preview={previewMode} duration={TOTAL_SECONDS} bind:t label={sceneLabel(t)}>
      <div class="vid-canvas" data-video-canvas>
    <!-- Header, set like the growth video's title bar. #336 -->
    <div class="vid-header">
      <div class="vid-header-title">{m.video_title()}</div>
    </div>

    <!-- Map: top beat — where the agreements are -->
    <div class="vid-map">
      <NationalMap agencies={data.agencies} terminatedAgencies={data.terminatedAgencies} {cursorIdx} lower48 dotScale={1.3} onReady={onMapReady} />
    </div>

    <!-- Center band: headline agencies number (left) + animated stat stack
         (right) split by a central spine, sat in the optical middle where social
         chrome (caption, handle, action rail) can't reach. -->
    <div class="vid-band">
      <div class="vid-hero">
        <div class="vid-hero-num">{intFmt.format(Math.round(countAtCursor))}</div>
        <div class="vid-hero-unit">{m.video_hero_unit()}</div>
      </div>
      <div class="vid-band-div" aria-hidden="true"></div>
      <div class="vid-stats">
        <div class="vid-stat-date">{exactDate}</div>
        <div class="vid-stat">
          <span class="vid-stat-num">{intFmt.format(Math.round(agreementsAtCursor))}</span>
          <span class="vid-stat-label">{m.video_agreements()}</span>
        </div>
        <div class="vid-stat">
          <span class="vid-stat-num">{statesAtCursor}<span class="vid-ast">*</span></span>
          <span class="vid-stat-label">{m.video_states()}</span>
        </div>
        <div class="vid-stat">
          <span class="vid-stat-num">{popFmt.format(Math.max(0, popAtCursor))}</span>
          <span class="vid-stat-label">{m.video_pop_sub()}</span>
        </div>
        <div class="vid-territories">*{m.video_territories_note()}</div>
      </div>
    </div>

    <!-- Trend chart: bottom band — the climb, broken out by model -->
    <div class="vid-chart" bind:clientWidth={chartW}>
      <VideoTrendChart trendMonths={data.trendMonths} trend={data.trend} {cursorIdx} height={440} />
    </div>

    <!-- Source, lower-left corner (over the map) -->
    <div class="vid-source">{m.video_source()}</div>

    <!-- Wordmark + provenance, lower-right corner -->
    <div class="vid-watermark">
      <div class="vid-wm-brand">287(g) Watch</div>
      <div class="vid-wm-url">287g.recoveredfactory.net</div>
      {#if asOf}<div class="vid-wm-meta">{m.video_data_as_of()} {asOf} · CC BY 4.0</div>{/if}
    </div>

    <!-- Crossfade veil (kept for safety; unused by the title-card intro) -->
    <div class="vid-veil" style:opacity={veilOpacity}></div>

    <!-- Title card: the TODAY headline over a ghosted US map (today's dots),
         dissolving into the running composite. Opaque panel so it hides the
         cursor snap. -->
    <div class="vid-title" style:opacity={titleOpacity} aria-hidden={titleOpacity === 0}>
      <div class="vid-title-map">
        <NationalMap agencies={data.agencies} terminatedAgencies={data.terminatedAgencies} cursorIdx={maxIdx} lower48 dotScale={1.1} onReady={onMapReady} />
      </div>
      <div class="vid-title-scrim"></div>
      <div class="vid-title-inner">
        <div class="vid-title-brand">287(g) Watch</div>
        <div class="vid-title-num">{intFmt.format(Math.round(heroToday))}</div>
        <div class="vid-title-unit">{m.video_hero_unit()}</div>
        {#if asOf}<div class="vid-title-asof">{m.video_data_as_of()} {asOf}</div>{/if}
      </div>
    </div>
      </div>
</VideoPreviewStage>

<style>
  .vid-canvas {
    position: relative;
    width: 1080px;
    height: 1920px;
    overflow: hidden;
    background: var(--color-paper-50);
    color: var(--color-ink-900);
    display: flex;
    flex-direction: column;
    justify-content: center;
    font-family: "Inter", system-ui, sans-serif;
    transform-origin: center center;
  }

  /* Trend chart: top band, dropped down off the very top edge so it clears the
     platform's top chrome. The big per-model end-labels (sized in
     VideoTrendChart) carry the values; this just sets the gutter. */
  /* Trend chart: bottom band — pulled in toward the centre, lifted off the
     bottom edge so the source/brand labels have room below it. */
  .vid-chart {
    flex: 0 0 auto;
    padding: 0 36px;
    margin-bottom: 104px;
  }

  /* Hide MapLibre's on-canvas controls + attribution on BOTH maps — the
     watermark carries attribution, and the zoom/nav chrome shouldn't bake in. */
  .vid-map :global(.maplibregl-ctrl-top-left),
  .vid-map :global(.maplibregl-ctrl-top-right),
  .vid-map :global(.maplibregl-ctrl-bottom-left),
  .vid-map :global(.maplibregl-ctrl-bottom-right),
  .vid-title-map :global(.maplibregl-ctrl-top-left),
  .vid-title-map :global(.maplibregl-ctrl-top-right),
  .vid-title-map :global(.maplibregl-ctrl-bottom-left),
  .vid-title-map :global(.maplibregl-ctrl-bottom-right) {
    display: none !important;
  }

  /* Center band: two columns split by a central spine. Grows to fill the gap
     between the chart and the map and centers its content, so the headline
     number lands on the true optical centre of the frame. */
  .vid-band {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 32px;
    margin: 26px 0;
    padding: 0 24px;
    /* Nudge the centred band up a touch — reads better than dead-centre and
       opens the gap to the chart below. */
    transform: translateY(-20px);
  }
  /* The central spine the two columns align to. */
  .vid-band-div {
    flex: 0 0 auto;
    align-self: center;
    width: 2px;
    height: 230px;
    background: var(--color-paper-200);
  }

  /* Left column: headline agencies number + its unit, right-aligned so both
     hug the spine. */
  .vid-hero {
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    text-align: right;
  }
  .vid-hero-num {
    /* Reserve the widest value (mono → 1ch exact) so it grows in place as it
       ticks past a digit instead of shoving the column off the spine. A soft
       brand-tinted glow lifts it off the flat dark so it reads as the subject. */
    display: inline-block;
    min-width: 5ch;
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-variant-numeric: tabular-nums;
    font-size: 172px;
    font-weight: 800;
    line-height: 0.86;
    letter-spacing: -0.03em;
    color: var(--color-ink-900);
  }
  .vid-hero-unit {
    margin-top: 18px;
    /* Width tuned so it breaks "agencies with" / "287(g) agreements" (two tidy
       lines) rather than after "287(g)" or splitting "287(g) agreements". */
    max-width: 475px;
    font-family: "Inter", system-ui, sans-serif;
    font-size: 46px;
    font-weight: 700;
    line-height: 1.1;
    letter-spacing: 0.01em;
    color: var(--color-ink-700);
  }

  /* Right column: left-aligned from the spine, smaller numbers + bigger labels
     (per the brief). Numbers right-align in a fixed-width box so they form a
     clean column and the labels begin on a common edge. */
  .vid-stats {
    flex: 0 1 auto;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 16px;
  }
  .vid-stat-date {
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-variant-numeric: tabular-nums;
    font-size: 34px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    white-space: nowrap;
    color: var(--color-ink-900);
    margin-bottom: 8px;
  }
  .vid-stat {
    display: flex;
    align-items: baseline;
    gap: 16px;
    white-space: nowrap;
  }
  .vid-stat-num {
    /* Wider than the widest value ("1,959" / "48.4M" = 5ch) so every number's
       box matches — right edges align AND the labels begin on a common edge,
       and the figures grow in place without shoving the label. */
    display: inline-block;
    min-width: 5.5ch;
    text-align: right;
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-variant-numeric: tabular-nums;
    font-size: 56px;
    font-weight: 800;
    line-height: 1;
    letter-spacing: -0.02em;
    /* A hair off pure white so the pure-white hero stays the single brightest
       element — hierarchy, not a contrast cut (these stay plenty legible). */
    color: var(--color-ink-900);
  }
  .vid-stat-label {
    font-family: "Inter", system-ui, sans-serif;
    font-size: 40px;
    font-weight: 600;
    color: var(--color-ink-500);
  }
  /* Footnote marker on the "states" number, keyed to the territories note */
  .vid-ast {
    vertical-align: super;
    font-size: 0.5em;
    color: var(--color-ink-500);
  }
  .vid-territories {
    margin-top: 10px;
    font-family: "Inter", system-ui, sans-serif;
    font-size: 20px;
    font-weight: 500;
    white-space: nowrap;
    color: var(--color-ink-500);
  }

  /* Map: the supporting bottom beat — fixed height, lifted off the bottom edge
     so the bigger brand/source labels have room below it. A wide side gutter
     shrinks the country a touch; MapLibre re-fits to the narrower width. */
  /* Map: top beat — pulled in toward the centre, with breathing room above it
     from the centered canvas group. */
  /* Full-bleed like the growth video. */
  .vid-map {
    position: relative;
    flex: 0 0 auto;
    height: 600px;
  }

  /* Source credit, lower-left corner */
  .vid-source {
    position: absolute;
    left: 40px;
    bottom: 50px;
    z-index: 10;
    max-width: 560px;
    font-size: 24px;
    font-weight: 500;
    color: var(--color-ink-700);
    line-height: 1.35;
    pointer-events: none;
  }

  /* Watermark + brand, lower-right corner of the canvas */
  /* In the flow right above the map, in the map's own background (NationalMap's
     C.bg), so title and map read as one block. */
  .vid-header {
    flex: 0 0 auto;
    background: #BFC6CF;
    padding: 40px 60px 12px;
  }
  .vid-header-title {
    font-family: "Bitter", Georgia, serif;
    font-size: 72px;
    font-weight: 700;
    line-height: 1.06;
    color: var(--color-ink-900);
  }
  .vid-watermark {
    position: absolute;
    right: 40px;
    bottom: 46px;
    text-align: right;
    line-height: 1.28;
    pointer-events: none;
    z-index: 10;
  }
  .vid-wm-brand {
    font-family: "Bitter", Georgia, serif;
    font-size: 40px;
    font-weight: 700;
    letter-spacing: -0.01em;
    line-height: 1.1;
    color: var(--color-ink-900);
    margin-bottom: 4px;
  }
  .vid-wm-url {
    margin-top: 4px;
    font-size: 27px;
    font-weight: 600;
    color: var(--color-ink-900);
  }
  .vid-wm-meta {
    font-size: 22px;
    color: var(--color-ink-700);
  }

  /* Vignette — darkens the frame edges so the composition focuses inward and the
     plain areas don't read flat. */

  /* Crossfade veil (kept for safety; the title-card intro doesn't use it) */
  .vid-veil {
    position: absolute;
    inset: 0;
    background: var(--color-paper-50);
    pointer-events: none;
    z-index: 40;
  }

  /* Title card: opaque dark panel + ghosted US map (today's dots) + centered
     TODAY headline. Dissolves over the composite (driven by titleOpacity);
     opaque so the cursor snap (today → Dec 2024 start) hides under it. */
  .vid-title {
    position: absolute;
    inset: 0;
    z-index: 50;
    pointer-events: none;
    overflow: hidden;
    background: var(--color-paper-50);
  }
  .vid-title-map {
    position: absolute;
    inset: 0;
    opacity: 0.7;
  }
  /* Darken the centre so the big number reads over the dots, keep the dotted
     edges visible. */
  .vid-title-scrim {
    position: absolute;
    inset: 0;
    background: radial-gradient(ellipse 84% 52% at 50% 47%, rgba(253, 253, 253, 0.9) 0%, rgba(253, 253, 253, 0.45) 48%, rgba(253, 253, 253, 0.8) 100%);
  }
  .vid-title-inner {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 0 60px;
  }
  .vid-title-brand {
    font-family: "Bitter", Georgia, serif;
    font-size: 54px;
    font-weight: 700;
    letter-spacing: -0.01em;
    color: var(--color-ink-700);
    margin-bottom: 30px;
  }
  .vid-title-num {
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-variant-numeric: tabular-nums;
    font-size: 240px;
    font-weight: 800;
    line-height: 0.86;
    letter-spacing: -0.03em;
    color: var(--color-ink-900);
  }
  .vid-title-unit {
    margin-top: 22px;
    max-width: 16ch;
    font-family: "Inter", system-ui, sans-serif;
    font-size: 50px;
    font-weight: 700;
    line-height: 1.08;
    color: var(--color-ink-700);
  }
  .vid-title-asof {
    margin-top: 28px;
    font-family: "Inter", system-ui, sans-serif;
    font-size: 30px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--color-ink-500);
  }

</style>
