<script lang="ts">
  // ── /video/new-agencies — the Reel about the latest signings (#351) ────────
  // A fixed 1080×1920 canvas: the week's count, the national map with the
  // week's agencies popping in over the twelve weeks before (dark) and the
  // rest (soft), a fly-in to each top state with its list, then the total. The
  // map is one SVG and the camera is its viewBox; dot area is sworn officers.
  // Timing lives in $lib/video/newAgenciesStoryboard. ?t=<seconds> renders that
  // frame, ?preview adds the phone stage and controls, and the bake drives
  // window.__bake and screenshots [data-video-canvas].
  //
  // Everything hangs from 115px down. Instagram's header takes less of the top
  // than its caption and buttons take of the bottom (David, from the first
  // live post), so the frame sits high and the footer stays clear of the
  // caption.
  import type { PageData } from "./$types";
  import { onMount } from "svelte";
  import { page } from "$app/stores";
  import { getLocale } from "$lib/paraglide/runtime";
  import { m } from "$lib/paraglide/messages.js";
  import { STATE_NAMES } from "$lib/states";
  import VideoPreviewStage from "$lib/components/VideoPreviewStage.svelte";
  import { BEATS, frameAt, sceneLabel, stateBox, totalSeconds, type Box } from "$lib/video/newAgenciesStoryboard";

  export let data: PageData;

  // The Daybook 287(g) slide's red and land. The twelve weeks before are a
  // steel blue and everything earlier a pale gray: two grays a step apart read
  // as one (David), near-black was too heavy, pink, amber and teal fought the
  // red. Red against blue also holds for the common color-vision deficiencies.
  const NEW = "#e8244f";
  const EARLIER = "#3F6E9E";
  const OLDER = "#C3C9D0";
  const LAND = "#E6E9ED";
  const ALSO_SHOWN = 4;
  const LABEL_PX = 24; // map label size on screen
  const LABEL_LINE = 1.15;

  $: localeTag = getLocale() === "es" ? "es-MX" : "en-US";
  $: int = new Intl.NumberFormat(localeTag);
  const dateFmt = (tag: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(tag, { ...opts, timeZone: "UTC" });
  const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
  $: longDate = (iso: string) => dateFmt(localeTag, { year: "numeric", month: "long", day: "numeric" }).format(utc(iso));
  $: dayMonth = (iso: string) => dateFmt(localeTag, { month: "long", day: "numeric" }).format(utc(iso));
  $: shortDay = (iso: string) => dateFmt(localeTag, { month: "short", day: "numeric" }).format(utc(iso));
  $: shortRange = (a: string, b: string) => dateFmt(localeTag, { month: "short", day: "numeric" }).formatRange(utc(a), utc(b));

  $: weekRange = shortRange(data.weekStart, data.release);
  $: earlierRange = shortRange(data.quarterStart, data.earlierEnd);

  $: nation = [0, 0, data.map.w, data.map.h] as Box;
  // One stop per zoomed state, then the +1 states, framed together.
  $: boxes = [
    ...data.shown.map((s) => stateBox(data.map.boxes[s.abbr], data.map.w, data.map.h)),
    ...(data.singles ? [data.singles.box ? stateBox(data.singles.box, data.map.w, data.map.h) : nation] : []),
  ];
  $: stopNames = [...data.shown.map((s) => s.abbr), ...(data.singles ? ["+1 states"] : [])];
  $: duration = totalSeconds(boxes.length);

  // A plain visit shows the national picture with every new agency in.
  let t = BEATS.open + BEATS.reveal + BEATS.settle / 2;
  $: f = frameAt(t, nation, boxes);
  $: zoom = data.map.w / f.cam[2];
  // Dots grow a little as the camera closes in, not in proportion, or a state
  // view would be all dot.
  $: rScale = 1 / zoom ** 0.75;
  $: focus = f.panel === "state" ? data.shown[f.stateIdx] ?? null : null;
  $: onesIdx = data.singles ? data.shown.length : -2;
  $: onesUp = f.panel === "state" && f.stateIdx === onesIdx;

  // Each stop highlights its states: a soft paper veil over every other state
  // (dots included) and a light outline. Moving between stops, the old
  // highlight fades out as the new one fades in.
  const VEIL = 0.45;
  $: stopStates = (i: number) => (i < 0 ? [] : i < data.shown.length ? [data.shown[i].abbr] : data.singles?.states ?? []);
  $: highlights = [
    { abbrs: stopStates(f.fromIdx), o: 1 - f.p },
    { abbrs: stopStates(f.panel === "state" ? f.stateIdx : -1), o: f.p },
  ]
    .filter((h) => h.abbrs.length && h.o > 0)
    .map((h) => ({ ...h, paths: data.map.states.filter((s) => h.abbrs.includes(s.abbr)) }));

  // A soft leading edge sweeps the new dots in, in signing order, each with a
  // small overshoot so it reads as a pop.
  const BAND = 0.25;
  const popAt = (seq: number, reveal: number) => {
    const p = Math.max(0, Math.min(1, (reveal * (1 + BAND) - seq) / BAND));
    return p === 0 ? 0 : 1 + 2.9 * (p - 1) ** 3 + 1.9 * (p - 1) ** 2;
  };
  // Each pop also sends out a ring, so a small agency on the national map
  // still catches the eye. It starts as the dot does (popAt's leading edge)
  // and runs RIPPLE seconds of clock time, past the end of the sweep.
  const RIPPLE = 0.9;
  const rippleAt = (seq: number, t: number) => {
    const q = (t - (BEATS.open + (seq / (1 + BAND)) * BEATS.reveal)) / RIPPLE;
    return q > 0 && q < 1 ? q : 0;
  };

  const triples = (flat: number[]) => Array.from({ length: flat.length / 3 }, (_, i) => flat.slice(3 * i, 3 * i + 3));
  $: olderPts = triples(data.map.olderDots);
  $: earlierPts = triples(data.map.earlierDots);

  // Map labels, only when zoomed in: a state's biggest new agencies on its
  // hold, and every +1 agency that fits on theirs. Long names break over two
  // lines; a label takes the right of its dot, else the left, staying in
  // frame, and one that would overlap a bigger agency's label is dropped. All
  // in screen pixels, then mapped into the camera's units.
  type Placed = { lines: string[]; x: number; y: number; anchor: "start" | "end" };
  const wrap = (name: string) => {
    if (name.length <= 22) return [name];
    const words = name.split(" ");
    let best = 1;
    for (let i = 1; i < words.length; i++)
      if (Math.abs(words.slice(0, i).join(" ").length - name.length / 2) < Math.abs(words.slice(0, best).join(" ").length - name.length / 2)) best = i;
    return [words.slice(0, best).join(" "), words.slice(best).join(" ")];
  };
  function placeLabels(marks: { name: string; x: number; y: number; r: number }[], cam: Box): Placed[] {
    const k = data.map.w / cam[2]; // screen px per map unit
    const toScreen = (x: number, y: number) => [(x - cam[0]) * k, (y - cam[1]) * k];
    const taken: [number, number, number, number][] = [];
    const out: Placed[] = [];
    for (const mk of marks) {
      const lines = wrap(mk.name);
      const w = Math.max(...lines.map((l) => l.length)) * LABEL_PX * 0.56;
      const h = lines.length * LABEL_PX * LABEL_LINE;
      const [sx, sy] = toScreen(mk.x, mk.y);
      const gap = mk.r * (1 / k) ** 0.75 * k + 8;
      const y0 = Math.max(6, Math.min(data.map.h - 6 - h, sy - h / 2));
      const fits = (b: number[]) =>
        b[0] >= 12 && b[2] <= data.map.w - 12 && !taken.some((t) => b[0] < t[2] && t[0] < b[2] && b[1] < t[3] && t[1] < b[3]);
      const right: [number, number, number, number] = [sx + gap, y0, sx + gap + w, y0 + h];
      const left: [number, number, number, number] = [sx - gap - w, y0, sx - gap, y0 + h];
      const box = fits(right) ? right : fits(left) ? left : null;
      if (!box) continue;
      taken.push(box);
      const start = box === right;
      out.push({ lines, x: (start ? box[0] : box[2]) / k + cam[0], y: box[1] / k + cam[1], anchor: start ? "start" : "end" });
    }
    return out;
  }
  $: labelMarks = focus ? focus.marks : onesUp ? data.singles!.marks : [];
  $: labels = f.labelIn > 0 && labelMarks.length ? placeLabels(labelMarks, f.cam) : [];
  // On the +1 screen the zoomed states' red steps back further still.
  $: dimmed = (f.panel === "state" && f.stateIdx === onesIdx ? f.p : 0) + (f.fromIdx === onesIdx ? 1 - f.p : 0);

  $: alsoList = data.others
    .slice(0, ALSO_SHOWN)
    .map((s) => `${STATE_NAMES[s.abbr] ?? s.abbr} +${int.format(s.count)}`)
    .join(" · ");
  $: alsoMore = Math.max(0, data.others.length - ALSO_SHOWN);

  $: asOf = data.snapshotDate ? longDate(data.snapshotDate.slice(0, 10)) : "";

  // The post's caption and title, from the same numbers as the frames. The bake
  // writes them beside the video, and the social job posts them as they are.
  // The lead fits before Instagram's "more"; then the biggest names, any
  // sheriff's race on the coming ballot, the running total, the states.
  $: site = getLocale() === "es" ? "287g.recoveredfactory.net/es" : "287g.recoveredfactory.net";
  $: listOf = (items: string[]) => new Intl.ListFormat(localeTag, { type: "conjunction" }).format(items);
  $: stateName = (abbr: string) => STATE_NAMES[abbr] ?? abbr;
  $: singlesLine = data.singles
    ? `${data.singles.count === 1 ? m.reel_singles_one({ count: int.format(data.singles.count) }) : m.reel_singles_other({ count: int.format(data.singles.count) })}, ${m.reel_each()}`
    : "";
  $: ballot = data.caption.onBallot.map((b) => `${b.county} (${stateName(b.state)})`);
  $: ballotLine = !ballot.length
    ? ""
    : ballot.length === 1
      ? m.reel_caption_ballot_one({ county: ballot[0], date: dayMonth(data.caption.electionDay!) })
      : m.reel_caption_ballot_other({ list: listOf(ballot), date: dayMonth(data.caption.electionDay!) });
  $: amongLine = data.caption.among.length
    ? m.reel_caption_among({ list: listOf(data.caption.among.map((a) => `${a.name} (${stateName(a.state)})`)) })
    : "";
  $: count = int.format(data.newCount);
  $: caption = [
    (data.newCount === 1 ? m.reel_caption_lead_one : m.reel_caption_lead_other)({ count, date: dayMonth(data.release) }),
    "",
    [amongLine, ballotLine].filter(Boolean).join(" "),
    "",
    m.reel_caption_total({ total: int.format(data.total), states: int.format(data.stateCount), baseline: int.format(data.caption.baseline) }),
    "",
    [...data.shown, ...data.others].map((s) => `${stateName(s.abbr)} +${int.format(s.count)}`).concat(singlesLine ? [singlesLine] : []).join(" · "),
    "",
    m.reel_caption_cta({ url: `https://${site}` }),
    "",
    `${m.video_source()}. ${m.video_data_as_of()} ${asOf}.`,
    "",
    [m.reel_caption_tags(), ...data.shown.map((s) => `#${stateName(s.abbr).replace(/\s+/g, "")}`)].join(" "),
  ]
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
  $: title = (data.newCount === 1 ? m.reel_yt_title_one : m.reel_yt_title_other)({ count, date: dayMonth(data.release) });

  // ?preview: the phone stage, plus a picker to replay an earlier update and a
  // language switch.
  $: previewMode = $page.url.searchParams.has("preview");

  const withParam = (key: string, value: string) => {
    const u = new URL($page.url);
    u.searchParams.set(key, value);
    return u.pathname + u.search;
  };
  $: inLang = (lang: string) => withParam("preview", "").replace(/^\/(en|es)\//, `/${lang}/`);

  let fontsReady = false;
  onMount(() => {
    const tp = $page.url.searchParams.get("t");
    if (tp !== null && Number.isFinite(Number(tp))) t = Number(tp);
    document.fonts.ready.then(() => {
      fontsReady = true;
      // The trend bake waits on this flag (it's NationalMap's); there's no WebGL here.
      (window as any).__mapReady = true;
    });
    (window as any).__bake = {
      ready: () => fontsReady,
      bounds: () => ({ totalSeconds: duration }),
      // What the bake writes beside the video: the release it covers, the
      // caption, and the frame to use as the cover (every new dot in).
      meta: () => ({
        release: data.release,
        weekStart: data.weekStart,
        newCount: data.newCount,
        caption,
        title,
        coverAt: BEATS.open + BEATS.reveal + BEATS.settle / 2,
      }),
      seek: (s: number) => (t = s),
    };
    return () => {
      delete (window as any).__bake;
    };
  });
</script>

<svelte:head>
  <title>287(g) Watch — new agencies video frame</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<VideoPreviewStage preview={previewMode} {duration} bind:t label={sceneLabel(t, stopNames)}>
<div class="reel" data-video-canvas>
  <div class="panel" style:opacity={f.panel === "count" ? f.panelIn : 0}>
    <div class="kicker">{m.reel_kicker({ date: longDate(data.release) })}</div>
    <div class="big" style:color={NEW}>+{int.format(data.newCount)}</div>
    <div class="unit">{data.newCount === 1 ? m.reel_signed_one() : m.reel_signed_other()}</div>
    <div class="since">{m.reel_week({ date: dayMonth(data.release) })}</div>
  </div>

  {#each data.shown as s, i}
    <div class="panel" style:opacity={f.panel === "state" && f.stateIdx === i ? f.panelIn : 0}>
      <div class="state-head">
        <span class="state-name">{STATE_NAMES[s.abbr] ?? s.abbr}</span>
        <span class="state-count" style:color={NEW}>+{int.format(s.count)}</span>
      </div>
      <ul class="rows">
        {#each s.rows as row}
          {#if row.kind === "divider"}
            <li class="divider"><span>{m.reel_earlier({ range: earlierRange, count: int.format(row.count) })}</span></li>
          {:else if row.kind === "more"}
            <li class="more">{m.reel_more({ count: int.format(row.count) })}</li>
          {:else}
            <li class="row row--{row.kind}">
              <i style:background={row.kind === "recent" ? NEW : EARLIER}></i>
              <span class="name">{row.agency.name}</span>
              {#if row.agency.signed}<span class="signed">{shortDay(row.agency.signed)}</span>{/if}
            </li>
          {/if}
        {/each}
      </ul>
    </div>
  {/each}

  {#if data.singles}
    <div class="panel" style:opacity={onesUp ? f.panelIn : 0}>
      <div class="state-head">
        <span class="state-name state-name--ones">
          {data.singles.count === 1 ? m.reel_singles_one({ count: int.format(data.singles.count) }) : m.reel_singles_other({ count: int.format(data.singles.count) })}
        </span>
        <span class="state-count state-count--ones" style:color={NEW}>{m.reel_each()}</span>
      </div>
      <ul class="rows">
        {#each data.singles.rows as { abbr, agency }}
          <li class="row row--recent">
            <i style:background={NEW}></i>
            <!-- No date: they all signed this week, and the names need the room. -->
            <span class="name"><b>{STATE_NAMES[abbr] ?? abbr}</b> <span class="agency">{agency.name}</span></span>
          </li>
        {/each}
        {#if data.singles.more > 0}
          <li class="more">{data.singles.more === 1 ? m.reel_also_more_one({ count: int.format(data.singles.more) }) : m.reel_also_more_other({ count: int.format(data.singles.more) })}</li>
        {/if}
      </ul>
    </div>
  {/if}

  <div class="panel" style:opacity={f.panel === "close" ? f.panelIn : 0}>
    <div class="big big--total">{int.format(data.total)}</div>
    <div class="unit unit--total">{m.video_hero_unit()}</div>
    <div class="since since--total">{m.reel_total_states({ count: int.format(data.stateCount) })}</div>
    {#if alsoList}
      <div class="also">
        {m.reel_also({ states: alsoList })}{#if alsoMore > 0}{" "}{alsoMore === 1 ? m.reel_also_more_one({ count: int.format(alsoMore) }) : m.reel_also_more_other({ count: int.format(alsoMore) })}{/if}
      </div>
    {/if}
    <div class="cta"><b>{m.reel_cta()}</b> 287g.recoveredfactory.net</div>
  </div>

  <div class="legend" aria-hidden="true">
    {#each [[NEW, data.newCount, weekRange], [EARLIER, data.earlierCount, earlierRange], [OLDER, data.olderCount, m.reel_tier_older()]] as [color, count, label], j}
      <div class="tier"><i class:dot--new={j === 0} style:background={color}></i><b>{int.format(Number(count))}</b><span>{label}</span></div>
    {/each}
    <div class="size-note">{m.reel_dot_size()}</div>
  </div>

  <svg class="map" viewBox={f.cam.join(" ")} width={data.map.w} height={data.map.h} aria-hidden="true">
    <g fill={LAND} stroke="#fff" stroke-width={1.6 / zoom} stroke-linejoin="round">
      {#each data.map.states as st (st.abbr)}<path d={st.d} />{/each}
    </g>
    <g fill={OLDER} fill-opacity="0.5" stroke="#fff" stroke-opacity="0.6" stroke-width={0.5 * rScale}>
      {#each olderPts as [x, y, r]}<circle cx={x} cy={y} r={r * rScale} />{/each}
    </g>
    <g fill={EARLIER} fill-opacity="0.85" stroke="#fff" stroke-width={0.8 * rScale}>
      {#each earlierPts as [x, y, r]}<circle cx={x} cy={y} r={r * rScale} />{/each}
    </g>
    {#if f.panel === "count"}
      <g fill="none" stroke={NEW}>
        {#each data.map.recentDots as [x, y, r, seq]}
          {@const q = rippleAt(seq, t)}
          {#if q > 0}<circle cx={x} cy={y} r={r * (1 + 2.6 * q)} stroke-width={3.5 * (1 - q)} opacity={0.9 * (1 - q)} />{/if}
        {/each}
      </g>
    {/if}
    <g fill={NEW} stroke="#fff" stroke-width={2.4 * rScale}>
      {#each data.map.recentDots as [x, y, r, seq, one]}
        {@const k = popAt(seq, f.reveal)}
        {#if k > 0}<circle cx={x} cy={y} r={r * rScale * k} opacity={one ? 1 : 1 - 0.6 * dimmed} />{/if}
      {/each}
    </g>
    {#each highlights as h}
      <g fill="var(--color-paper-50)" opacity={VEIL * h.o}>
        {#each data.map.states as st (st.abbr)}{#if !h.abbrs.includes(st.abbr)}<path d={st.d} />{/if}{/each}
      </g>
      <g fill="none" stroke="var(--color-ink-500)" stroke-opacity={0.7 * h.o} stroke-width={1.6 / zoom} stroke-linejoin="round">
        {#each h.paths as st (st.abbr)}<path d={st.d} />{/each}
      </g>
    {/each}
    {#if labels.length}
      <g class="labels" opacity={f.labelIn} font-size={LABEL_PX / zoom} stroke-width={6 / zoom}>
        {#each labels as lb}
          <text x={lb.x} y={lb.y} text-anchor={lb.anchor}>
            {#each lb.lines as line, j}<tspan x={lb.x} dy={(j === 0 ? 0.85 : LABEL_LINE) * (LABEL_PX / zoom)}>{line}</tspan>{/each}
          </text>
        {/each}
      </g>
    {/if}
  </svg>

  <footer class="foot">
    <div class="brand">
      <div class="wm">287(g) Watch</div>
      <div class="url">287g.recoveredfactory.net</div>
    </div>
    <div class="credits">
      <div>{m.video_source()}</div>
      {#if asOf}<div class="asof">{m.video_data_as_of()} {asOf} · CC BY 4.0</div>{/if}
    </div>
  </footer>
</div>

  <svelte:fragment slot="controls">
    <label class="pick">
      ICE update
      <select value={data.release} on:change={(e) => (location.href = withParam("release", e.currentTarget.value))}>
        {#each data.updates as d}<option value={d}>{d}</option>{/each}
      </select>
    </label>
    <div class="langs"><a href={inLang("en")}>EN</a> · <a href={inLang("es")}>ES</a></div>
  </svelte:fragment>
</VideoPreviewStage>

<style>
  .reel {
    position: relative;
    width: 1080px;
    height: 1920px;
    overflow: hidden;
    background: var(--color-paper-50);
    color: var(--color-ink-900);
    font-family: "Inter", system-ui, sans-serif;
  }

  .panel {
    position: absolute;
    left: 80px;
    right: 80px;
    top: 760px;
    height: 552px;
  }
  .kicker {
    font-size: 32px;
    font-weight: 600;
    color: var(--color-ink-500);
  }
  .big {
    font-size: 200px;
    font-weight: 800;
    line-height: 0.95;
    letter-spacing: -0.03em;
    font-variant-numeric: tabular-nums;
    margin-top: 12px;
  }
  .big--total {
    font-size: 170px;
    margin: 0 0 12px;
  }
  .unit {
    font-family: "Bitter", Georgia, serif;
    font-size: 64px;
    font-weight: 700;
    line-height: 1.08;
    max-width: 900px;
  }
  .since {
    margin-top: 18px;
    font-size: 36px;
    font-weight: 500;
    color: var(--color-ink-700);
  }

  .state-head {
    display: flex;
    align-items: baseline;
    gap: 24px;
    margin-bottom: 22px;
  }
  .state-name {
    font-family: "Bitter", Georgia, serif;
    font-size: 96px;
    font-weight: 700;
    line-height: 1;
  }
  .state-count {
    font-size: 96px;
    font-weight: 800;
    line-height: 1;
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .rows li {
    height: 60px;
    line-height: 60px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 16px;
    font-size: 33px;
  }
  .row i {
    flex: none;
    width: 16px;
    height: 16px;
    border-radius: 50%;
  }
  .row--recent .name {
    font-weight: 700;
  }
  .row--earlier {
    font-style: italic;
    font-size: 30px;
    color: var(--color-ink-500);
  }
  .name {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .state-name--ones {
    font-size: 80px;
  }
  .state-count--ones {
    font-size: 56px;
  }
  .row .agency {
    font-weight: 500;
    color: var(--color-ink-700);
  }
  .signed {
    flex: none;
    font-size: 26px;
    font-style: normal;
    color: var(--color-ink-500);
  }
  .divider {
    display: flex;
    align-items: center;
    gap: 16px;
    font-size: 26px;
    font-weight: 600;
    color: var(--color-ink-500);
  }
  .divider::before,
  .divider::after {
    content: "";
    height: 2px;
    background: var(--color-paper-200);
  }
  .divider::before {
    width: 32px;
  }
  .divider::after {
    flex: 1;
  }
  .more {
    font-size: 32px;
    color: var(--color-ink-500);
  }

  .unit--total {
    font-size: 56px;
  }
  .since--total {
    margin-top: 12px;
  }
  .also {
    margin-top: 20px;
    font-size: 30px;
    line-height: 1.3;
    color: var(--color-ink-500);
  }
  .cta {
    margin-top: 20px;
    font-size: 38px;
    color: var(--color-ink-900);
  }

  /* The map leads (David's pick of four, 2026-10-23), with the numbers and
     lists under it. The legend is a compact key in the map's lower-left corner
     (open ocean and Mexico at the national view), so it reads as part of the
     map rather than a row of numbers competing with the headline. */
  .legend {
    position: absolute;
    left: 72px;
    top: 555px;
    z-index: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 12px 18px 12px 14px;
    border-radius: 14px;
    background: rgb(253 253 253 / 0.88);
  }
  .tier {
    display: grid;
    grid-template-columns: 22px 72px auto;
    align-items: center;
    column-gap: 10px;
    white-space: nowrap;
  }
  .tier i {
    justify-self: center;
    width: 16px;
    height: 16px;
    border-radius: 50%;
  }
  .tier i.dot--new {
    width: 22px;
    height: 22px;
  }
  .tier b {
    font-size: 24px;
    font-weight: 700;
    line-height: 1.1;
  }
  .tier span {
    font-size: 21px;
    color: var(--color-ink-500);
  }
  .size-note {
    margin-top: 4px;
    font-size: 18px;
    line-height: 1.3;
    color: var(--color-ink-500);
  }

  .map {
    position: absolute;
    left: 60px;
    top: 115px;
  }
  .labels {
    font-family: "Inter", system-ui, sans-serif;
    font-weight: 700;
    fill: var(--color-ink-900);
    stroke: #fff;
    stroke-linejoin: round;
    paint-order: stroke;
  }

  /* One unit under a hairline: the wordmark and address on the left, the
     credits on the right, both hung from the same top line. */
  .foot {
    position: absolute;
    left: 80px;
    right: 80px;
    top: 1415px;
    padding-top: 22px;
    border-top: 2px solid var(--color-paper-200);
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 40px;
  }
  .wm {
    font-family: "Bitter", Georgia, serif;
    font-size: 42px;
    font-weight: 700;
    line-height: 1;
  }
  .url {
    margin-top: 8px;
    font-size: 26px;
    font-weight: 600;
    color: var(--color-ink-700);
  }
  .credits {
    max-width: 520px;
    text-align: right;
    font-size: 22px;
    line-height: 1.4;
    color: var(--color-ink-500);
    text-wrap: balance;
  }
  .asof {
    white-space: nowrap;
    font-size: 22px;
    color: var(--color-ink-500);
  }

  .pick {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 15px;
  }
  .pick select {
    padding: 6px 8px;
    border-radius: 8px;
    font-size: 16px;
  }
  .langs a {
    color: #e2e8f0;
    font-weight: 700;
  }
</style>
