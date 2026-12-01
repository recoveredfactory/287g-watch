<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "$lib/paraglide/messages.js";
  import { getLocale } from "$lib/paraglide/runtime";
  import { localizeHref } from "$lib/localizeHref";
  import { STATE_NAMES } from "$lib/states";
  import { MODEL_COLORS } from "$lib/colors";
  import {
    decode, segBits, share, inFocus, coverers, routeStates, longestRun, nearest, shareNear,
    km100ToMi, routeLength, layerCount, dayToDate, dateToDay, agencyOn, patrolOn, union, northSouth,
    type Model, type Mode, type Levels, type Focus, type Coverer, type Seg,
  } from "$lib/interstates/model";
  import { RAMP, rampFor, TEXT_BLUE } from "$lib/interstates/colors";
  import InterstatesMap from "./InterstatesMap.svelte";
  import RouteStrip from "./RouteStrip.svelte";
  import CoverageTimeline from "./CoverageTimeline.svelte";
  import FocusPicker from "./FocusPicker.svelte";

  const localeTag = getLocale() === "es" ? "es-MX" : "en-US";
  const pctFmt = new Intl.NumberFormat(localeTag, { style: "percent", maximumFractionDigits: 0 });
  const intFmt = new Intl.NumberFormat(localeTag, { maximumFractionDigits: 0 });
  const OFF_MAP_MI = 300;
  const OFF_MAP_KM = OFF_MAP_MI * 1.609344;
  const monthFmt = new Intl.DateTimeFormat(localeTag, { month: "short", year: "numeric", timeZone: "UTC" });
  const monthLongFmt = new Intl.DateTimeFormat(localeTag, { month: "long", year: "numeric", timeZone: "UTC" });
  const dayFmt = new Intl.DateTimeFormat(localeTag, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const listFmt = new Intl.ListFormat(localeTag, { type: "conjunction" });
  const pct = (v: number) => pctFmt.format(v / 100);
  const mi = (v100m: number) => intFmt.format(km100ToMi(v100m));

  const LOWER48: [number, number, number, number] = [-125, 24.4, -66.95, 49.5];
  const ALL: Levels = { p: true, c: true, t: true };

  let { asOf = $bindable(null) }: { asOf?: string | null } = $props();

  let model = $state.raw<Model | null>(null);
  let failed = $state(false);
  let mode = $state<Mode>("tf");
  let lv = $state<Levels>({ ...ALL });
  let day = $state(0);
  let focus = $state<Focus>({ kind: "nation" });
  let picked = $state<number | null>(null);
  let hl = $state<{ kind: "agency"; idx: number } | { kind: "patrol"; st: string } | null>(null);
  let hover = $state<{ seg: number; x: number; y: number } | null>(null);
  // Where the reader is. `near` is the closest interstate; `show` is the stretch the map and the strip point at, the
  // same one until the reader asks for the closest covered stretch instead.
  type Spot = { seg: number; km: number; pt: [number, number] };
  let here = $state<{ lon: number; lat: number; near: Spot; show: Spot } | null>(null);
  let geo = $state<"idle" | "locating" | "denied" | "failed" | "outside">("idle");
  let playing = $state(false);
  let sortKey = $state<"route" | "now" | "then" | "run" | "len">("now");
  let sortDesc = $state(true);
  let mapW = $state(0);
  let timer: ReturnType<typeof setInterval> | null = null;

  onMount(() => {
    fetch("/data/dist/interstates.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((raw) => {
        const md = decode(raw);
        const q = new URLSearchParams(location.search);
        day = md.now;
        if (q.get("view") === "any") mode = "any";
        const levels = q.get("levels");
        if (levels) lv = { p: levels.includes("p"), c: levels.includes("c"), t: levels.includes("t") };
        const d = q.get("date");
        const n = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? dateToDay(md, d) : NaN;
        if (Number.isFinite(n)) day = Math.max(0, Math.min(md.now, n));
        const want = q.get("interstate")?.toUpperCase().replace(/^I-?\s*/, "I-");
        const ri = want ? md.routes.findIndex((r) => r.r === want) : -1;
        const st = q.get("state")?.toUpperCase();
        if (ri >= 0) focus = { kind: "route", ri };
        else if (st && md.stateBoxes[st] && md.states.includes(st)) focus = { kind: "state", st };
        model = md;
        asOf = md.asOf;
      })
      .catch(() => (failed = true));
    return () => timer && clearInterval(timer);
  });

  // ── the numbers ─────────────────────────────────────────────────────────────
  const bits = $derived(model ? segBits(model, day, mode, lv) : new Uint8Array(0));
  const bits0 = $derived(model ? segBits(model, -1, mode, lv) : new Uint8Array(0)); // the start of 2025
  const yearAgo = $derived(Math.max(0, day - 365));
  const bitsYear = $derived(model ? segBits(model, yearAgo, mode, lv) : new Uint8Array(0));
  const keep = $derived(model ? inFocus(model, focus) : () => true);
  const headline = $derived(model ? share(model, bits, keep) : 0);
  const then = $derived(model ? share(model, bits0, keep) : 0);
  const lastYear = $derived(model ? share(model, bitsYear, keep) : 0);
  const routeIdx = $derived(focus.kind === "route" ? focus.ri : -1);
  const route = $derived(model && routeIdx >= 0 ? model.routes[routeIdx] : null);
  const focusState = $derived(focus.kind === "state" ? focus.st : null);
  const allLevels = $derived(lv.p && lv.c && lv.t);
  const noLevels = $derived(!lv.p && !lv.c && !lv.t);
  // Nothing covered in this view: what the widest count (any agreement, every level) would show.
  const widest = $derived(model && headline === 0 && focus.kind !== "nation" ? share(model, segBits(model, day, "any", ALL), keep) : 0);

  const subject = $derived(
    route ? m.interstates_subject_route({ route: route.r }) : focusState ? m.interstates_subject_state({ state: STATE_NAMES[focusState] }) : m.interstates_subject_nation(),
  );
  const predicate = $derived(mode === "tf" ? m.interstates_predicate_tf() : m.interstates_predicate_any());
  const levelNames = $derived([lv.p && m.interstates_count_p(), lv.c && m.interstates_count_c(), lv.t && m.interstates_count_t()].filter(Boolean) as string[]);
  const run = $derived(route ? longestRun(route, bits) : null);

  // ── the map's inputs ───────────────────────────────────────────────────────
  const sel = $derived.by(() => {
    if (!model) return new Set<number>();
    const h = hl;
    if (h?.kind === "agency") return new Set(model.agencySegs[h.idx].filter((i) => !route || model!.segs[i].ri === routeIdx));
    if (h?.kind === "patrol") return new Set(model.segs.filter((s) => s.st === h.st && keep(s)).map((s) => s.i));
    if (picked !== null) return new Set([picked]);
    return new Set<number>();
  });
  const view = $derived.by((): { b: [number, number, number, number]; key: string } => {
    if (!model) return { b: LOWER48, key: "nation" };
    if (here && route) {
      const pad = 0.35;
      const pt = here.show.pt;
      const [x0, y0, x1, y1] = [Math.min(here.lon, pt[0]), Math.min(here.lat, pt[1]), Math.max(here.lon, pt[0]), Math.max(here.lat, pt[1])];
      return { b: [x0 - pad, y0 - pad, x1 + pad, y1 + pad], key: `here:${here.lon},${here.lat}:${here.show.seg}` };
    }
    if (route) return { b: route.bbox, key: `route:${route.r}` };
    if (focusState) return { b: model.stateBoxes[focusState], key: `state:${focusState}` };
    return { b: LOWER48, key: "nation" };
  });

  // ── who's on a stretch ─────────────────────────────────────────────────────
  type Who = { level: "p" | "c" | "t"; name: string; slug: string; st: string; on: boolean; start: number | null; left: number | null; tf: boolean; officers: number | null };
  function whoOn(segs: Seg[]): Who[] {
    if (!model) return [];
    const out = new Map<string, Who>();
    for (const s of segs) {
      const p = model.patrols[s.st];
      if (p && lv.p) out.set(p.slug, { level: "p", name: p.name, slug: p.slug, st: s.st, on: patrolOn(p, day), start: p.day, left: null, tf: true, officers: null });
      for (const i of s.ag) {
        const a = model.agencies[i];
        if (!(a.level === "c" ? lv.c : lv.t)) continue;
        if (mode === "tf" && a.tf === null) continue;
        out.set(a.slug, { level: a.level, name: a.name, slug: a.slug, st: a.st, on: agencyOn(a, day, mode), start: mode === "tf" ? a.tf : a.signed, left: a.left, tf: a.tf !== null, officers: a.officers });
      }
    }
    const order = { p: 0, c: 1, t: 2 };
    return [...out.values()].sort((a, b) => Number(b.on) - Number(a.on) || order[a.level] - order[b.level] || a.name.localeCompare(b.name));
  }
  const hoverWho = $derived(model && hover ? whoOn([model.segs[hover.seg]]) : []);
  const pickedSeg = $derived(model && picked !== null ? model.segs[picked] : null);
  const pickedWho = $derived(pickedSeg ? whoOn([pickedSeg]) : []);

  // Who covers the route, state by state in route order.
  const byState = $derived(route ? routeStates(route, bits) : []);
  const routeGroups = $derived.by(() => {
    if (!model || !route) return [];
    return byState.map((row) => ({
      ...row,
      items: coverers(model!, { ...route, segs: route.segs.filter((s) => s.st === row.st) }, bits, day, mode, lv).filter((c) => c.mi >= 0.5),
    }));
  });
  const stateCoverers = $derived.by(() => {
    if (!model || !focusState) return [];
    const acc = new Map<string, Coverer>();
    for (const r of model.routes) {
      const segs = r.segs.filter((s) => s.st === focusState);
      if (!segs.length) continue;
      for (const c of coverers(model, { ...r, segs }, bits, day, mode, lv)) {
        const k = covKey(c);
        const prev = acc.get(k);
        if (prev) prev.mi += c.mi;
        else acc.set(k, { ...c });
      }
    }
    return [...acc.values()].filter((c) => c.mi >= 0.5).sort((a, b) => b.mi - a.mi);
  });
  const ends = $derived(
    !route ? ["", ""] : route.states.length > 1
        ? [STATE_NAMES[route.states[0]], STATE_NAMES[route.states[route.states.length - 1]]]
        : northSouth(route.r)
          ? [m.interstates_north(), m.interstates_south()]
          : [m.interstates_west(), m.interstates_east()],
  );

  // ── the table: every interstate ────────────────────────────────────────────
  const rows = $derived.by(() => {
    if (!model) return [];
    return model.routes
      .map((r, ri) => {
        const segs = focusState ? r.segs.filter((s) => s.st === focusState) : r.segs;
        if (!segs.length || !r.main) return null;
        const tot = segs.reduce((t, s) => t + s.len, 0);
        const cov = segs.reduce((t, s) => t + (bits[s.i] ? s.len : 0), 0);
        const covY = segs.reduce((t, s) => t + (bitsYear[s.i] ? s.len : 0), 0);
        const len = focusState ? union(segs.map((s) => [s.m0, s.m1])).reduce((t, [a, b]) => t + b - a, 0) : routeLength(r);
        return { ri, r, now: (100 * cov) / tot, then: (100 * covY) / tot, run: longestRun(focusState ? { ...r, segs } : r, bits).len, len };
      })
      .filter((x): x is NonNullable<typeof x> => !!x);
  });
  const sorted = $derived(
    [...rows].sort((a, b) => {
      const v = (x: (typeof rows)[number]) => (sortKey === "route" ? x.r.n : sortKey === "now" ? x.now : sortKey === "then" ? x.then : sortKey === "run" ? x.run : x.len);
      return (sortDesc ? -1 : 1) * (v(a) - v(b)) || a.r.n - b.r.n;
    }),
  );
  // Sorted by coverage, the routes with none get their own heading instead of a run of 0% rows.
  const firstZero = $derived(sortKey === "now" && sortDesc ? sorted.findIndex((r) => r.now === 0) : -1);
  function sortBy(k: typeof sortKey) {
    if (sortKey === k) sortDesc = !sortDesc;
    else {
      sortKey = k;
      sortDesc = k !== "route";
    }
  }
  const ariaSort = (k: typeof sortKey) => (sortKey === k ? (sortDesc ? "descending" : "ascending") : "none");

  // ── the finder ─────────────────────────────────────────────────────────────
  const pickerOptions = $derived.by(() => {
    if (!model) return [];
    const md = model;
    const segShare = (segs: Seg[]) => {
      const tot = segs.reduce((t, s) => t + s.len, 0);
      return tot ? (100 * segs.reduce((t, s) => t + (bits[s.i] ? s.len : 0), 0)) / tot : 0;
    };
    return [
      ...md.routes.filter((r) => r.main).map((r) => ({ kind: "route" as const, key: r.r, label: r.r, sub: r.states.join(" · "), main: r.main, share: segShare(r.segs) })),
      ...md.states.map((st) => ({ kind: "state" as const, key: st, label: STATE_NAMES[st], sub: "", main: false, share: segShare(md.segs.filter((s) => s.st === st)) })),
    ];
  });

  // ── actions ────────────────────────────────────────────────────────────────
  function setFocus(f: Focus) {
    focus = f;
    picked = null;
    hl = null;
    hover = null;
    here = null;
    geo = "idle";
  }
  function pickSeg(i: number | null) {
    if (!model) return;
    if (i === null) {
      picked = null;
      return;
    }
    const ri = model.segs[i].ri;
    if (!model.routes[ri].main && routeIdx !== ri) return;
    if (routeIdx !== ri) setFocus({ kind: "route", ri });
    picked = i;
  }
  function togglePlay() {
    if (!model) return;
    if (playing) {
      playing = false;
      if (timer) clearInterval(timer);
      return;
    }
    if (day >= model.now) day = 0;
    playing = true;
    timer = setInterval(() => {
      day = Math.min(model!.now, day + 7);
      if (day >= model!.now) {
        playing = false;
        if (timer) clearInterval(timer);
      }
    }, 90);
  }
  // The finder and the number, under the sticky header: where a pick in the table lands.
  let topEl = $state<HTMLDivElement>();
  const toTop = () => topEl?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  function locate() {
    if (!model || !navigator.geolocation) {
      geo = "failed";
      return;
    }
    geo = "locating";
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { longitude: lon, latitude: lat } = pos.coords;
        const near = nearest(model!, lon, lat);
        // Past this, the reader is off the map (Alaska, Hawaii, abroad): say so rather than fly to a road 1,000 miles
        // away. No point in the lower 48 is more than about 185 miles from an interstate.
        if (near.seg < 0 || near.km > OFF_MAP_KM) {
          here = null;
          geo = "outside";
          return;
        }
        focus = { kind: "route", ri: model!.segs[near.seg].ri };
        hl = null;
        picked = near.seg;
        here = { lon, lat, near, show: near };
        geo = "idle";
      },
      (err) => (geo = err.code === err.PERMISSION_DENIED ? "denied" : "failed"),
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 },
    );
  }
  const hereArea = $derived(model && here ? shareNear(model, bits, here.lon, here.lat, 80) : null);
  const hereRoute = $derived(model && here ? model.routes[model.segs[here.near.seg].ri] : null);
  // When the nearest stretch isn't covered in this view, the nearest one that is (null: it is; seg -1: none is).
  const hereCover = $derived.by(() => {
    if (!model || !here || bits[here.near.seg]) return null;
    const b = bits;
    return nearest(model, here.lon, here.lat, (s) => !!b[s.i]);
  });
  function showCover() {
    if (!model || !here || !hereCover || hereCover.seg < 0) return;
    focus = { kind: "route", ri: model.segs[hereCover.seg].ri };
    hl = null;
    hover = null;
    picked = hereCover.seg;
    here = { ...here, show: hereCover };
  }

  // The address bar carries the view, so a link opens on the same thing.
  $effect(() => {
    if (!model || playing) return;
    const u = new URL(location.href);
    const set = (k: string, v: string | null) => (v ? u.searchParams.set(k, v) : u.searchParams.delete(k));
    set("interstate", route ? route.r : null);
    set("state", focusState);
    set("view", mode === "any" ? "any" : null);
    set("levels", allLevels ? null : `${lv.p ? "p" : ""}${lv.c ? "c" : ""}${lv.t ? "t" : ""}` || "none");
    set("date", day < model.now ? dayToDate(model, day).toISOString().slice(0, 10) : null);
    if (u.href !== location.href) history.replaceState(history.state, "", u);
  });

  // January and July of each year, then today; a tick too close to today gives way to it.
  const timeTicks = $derived.by(() => {
    if (!model) return [];
    const md = model;
    const out: { day: number; label: string }[] = [];
    for (let y = Number(md.d0.slice(0, 4)); y <= Number(md.asOf.slice(0, 4)); y++) {
      for (const mo of ["01", "07"]) {
        const d = dateToDay(md, `${y}-${mo}-01`);
        if (d >= 0 && d < md.now - 75) out.push({ day: d, label: monthFmt.format(dayToDate(md, d)) });
      }
    }
    return [...out, { day: md.now, label: m.interstates_now() }];
  });
  const agencyHref = (slug: string) => localizeHref(`/agency/${slug}`);
  const stateHref = (st: string) => localizeHref(`/state/${st.toLowerCase()}`);
  const officers = (n: number | null) => (n ? (n === 1 ? m.interstates_officers_one() : m.interstates_officers({ count: intFmt.format(n) })) : "");
  const since = (start: number | null) =>
    start === null ? "" : start < 0 ? m.interstates_before_2025() : (mode === "tf" ? m.interstates_tf_since : m.interstates_signed)({ date: dayFmt.format(dayToDate(model!, start)) });
  const metaLine = (level: "p" | "c" | "t", tf: boolean, start: number | null, left: number | null, n: number | null, statewide = true) =>
    [
      level === "p" ? (statewide ? m.interstates_statewide() : "") : mode === "any" ? (tf ? m.interstates_model_tf() : m.interstates_model_jail()) : "",
      level === "p" ? m.interstates_tf_since({ date: dayFmt.format(dayToDate(model!, start!)) }) : since(start),
      left !== null ? m.interstates_left({ date: dayFmt.format(dayToDate(model!, left)) }) : "",
      officers(n),
    ]
      .filter(Boolean)
      .join(" · ");
  const levelLabel = (l: "p" | "c" | "t") => (l === "p" ? m.interstates_track_p() : l === "c" ? m.interstates_track_c() : m.interstates_track_t());
  const covKey = (c: Coverer) => (c.kind === "patrol" ? `p:${c.st}` : `a:${c.idx}`);
  const covLevel = (c: Coverer): "p" | "c" | "t" => (c.kind === "patrol" ? "p" : c.a.level);
  const byLevel = (list: Coverer[]) => (["p", "c", "t"] as const).map((l) => ({ l, items: list.filter((c) => covLevel(c) === l) })).filter((g) => g.items.length);
  const ctrlBorder = "border-color: color-mix(in srgb, var(--color-ink-500) 45%, transparent);";
</script>

{#snippet whoList(list: Who[], compact: boolean)}
  {#if list.length === 0}
    <p class="text-ink-500">{m.interstates_nobody()}</p>
  {:else}
    <ul class="space-y-1">
      {#each list as w (w.slug)}
        <li class={w.on ? "" : "text-ink-500"}>
          {#if compact}
            <span class="font-semibold">{w.name}</span>
          {:else}
            <a class="font-semibold text-ink-900 underline decoration-ink-500 underline-offset-2 hover:decoration-ink-900" href={agencyHref(w.slug)}>{w.name}</a>
          {/if}
          <span class="text-xs text-ink-500">· {levelLabel(w.level)}{w.on ? "" : ` · ${m.interstates_not_yet()}`}</span>
          {#if !compact}<div class="text-xs text-ink-500">{metaLine(w.level, w.tf, w.start, w.left, w.officers)}</div>{/if}
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

{#snippet covererItem(c: Coverer, showLevel: boolean)}
  {@const name = c.kind === "patrol" ? c.p.name : c.a.name}
  {@const slug = c.kind === "patrol" ? c.p.slug : c.a.slug}
  <li
    class="flex items-baseline justify-between gap-3 border-b py-1.5 text-sm last:border-b-0"
    style="border-color: var(--color-paper-100);"
    onmouseenter={() => (hl = c.kind === "patrol" ? { kind: "patrol", st: c.st } : { kind: "agency", idx: c.idx })}
    onmouseleave={() => (hl = null)}
  >
    <span class="min-w-0">
      <a class="font-semibold text-ink-900 underline decoration-ink-500 underline-offset-2 hover:decoration-ink-900" href={agencyHref(slug)}>{name}</a>
      <span class="block text-xs text-ink-500">
        {[
          showLevel ? levelLabel(covLevel(c)) : "",
          c.kind === "agency" ? metaLine(c.a.level, c.a.tf !== null, mode === "tf" ? c.a.tf : c.a.signed, c.a.left, c.a.officers) : metaLine("p", true, c.p.day, null, null, !showLevel),
        ]
          .filter(Boolean)
          .join(" · ")}
      </span>
    </span>
    <span class="shrink-0 font-mono text-xs tabular-nums text-ink-700">{m.interstates_mi({ n: intFmt.format(c.mi) })}</span>
  </li>
{/snippet}

{#snippet statesList(states: string[])}
  {#each states as st, i}{i ? " · " : ""}<span class={st === focusState ? "font-bold text-ink-900" : ""}>{st}</span>{/each}
{/snippet}

{#snippet pickedCard()}
  {#if pickedSeg && route}
    <div class="border p-3" style="border-color: var(--color-ink-900);">
      <div class="mb-2 flex items-start justify-between gap-2">
        <h3 class="text-sm font-semibold text-ink-900">{m.interstates_this_stretch({ route: route.r, state: STATE_NAMES[pickedSeg.st], from: mi(pickedSeg.m0), to: mi(pickedSeg.m1) })}</h3>
        <button type="button" class="text-xs text-ink-700 underline" onclick={() => (picked = null)}>{m.interstates_close()}</button>
      </div>
      <div class="text-sm">{@render whoList(pickedWho, false)}</div>
    </div>
  {/if}
{/snippet}

{#if failed}
  <p class="px-4 py-16 text-center text-sm text-ink-500">{m.interstates_failed()}</p>
{:else if !model}
  <div class="mx-auto flex h-[60vh] max-w-[1440px] items-center justify-center px-4 text-sm text-ink-500">{m.interstates_loading()}</div>
{:else}
  <section class="px-4 pb-6 pt-5 sm:px-6">
    <div class="mx-auto grid max-w-[1440px] grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-5 lg:grid-cols-[320px_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
      <!-- the finder, then the number; a pick in the table below scrolls back here -->
      <div bind:this={topEl} class="scroll-mt-40 lg:col-start-1 lg:row-start-1 lg:scroll-mt-28">
        <div class="flex items-end gap-2">
          <div class="min-w-0 flex-1">
            <FocusPicker
              options={pickerOptions}
              current={route ? route.r : focusState ? STATE_NAMES[focusState] : null}
              onchoose={(o) => setFocus(o.kind === "route" ? { kind: "route", ri: model!.routes.findIndex((r) => r.r === o.key) } : { kind: "state", st: o.key })}
              onclear={() => setFocus({ kind: "nation" })}
              fmtShare={pct}
              big
              labels={{ label: m.interstates_find_label(), placeholder: m.interstates_find_placeholder(), change: m.interstates_find_change(), clear: m.interstates_find_clear(), none: m.interstates_find_none(), noCoverage: m.interstates_no_coverage() }}
            />
          </div>
          <button type="button" onclick={locate} disabled={geo === "locating"} class="flex h-[46px] shrink-0 items-center gap-1.5 border bg-white px-3 text-sm font-semibold text-ink-900 hover:bg-paper-100 disabled:opacity-60" style={ctrlBorder}>
            <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /><circle cx="12" cy="12" r="7" /></svg>
            {geo === "locating" ? m.interstates_near_me_locating() : m.interstates_near_me()}
          </button>
        </div>
        {#if geo === "denied"}<p class="mt-2 text-xs text-ink-700">{m.interstates_near_me_denied()}</p>{/if}
        {#if geo === "failed"}<p class="mt-2 text-xs text-ink-700">{m.interstates_near_me_failed()}</p>{/if}
        {#if geo === "outside"}
          <div class="mt-3 border-l-4 px-3 py-2 text-sm" style="border-color: var(--color-ink-900); background: var(--color-paper-100);">
            <p class="text-ink-900">{m.interstates_near_me_outside({ mi: intFmt.format(OFF_MAP_MI) })}</p>
            <p class="mt-1 text-xs text-ink-500">{m.interstates_near_me_privacy()}</p>
          </div>
        {/if}
        {#if here && hereRoute}
          <div class="mt-3 border-l-4 px-3 py-2 text-sm" style="border-color: var(--color-ink-900); background: var(--color-paper-100);">
            <p class="text-ink-900">
              {here.near.km * 0.621371 > 60
                ? m.interstates_near_me_far({ mi: intFmt.format(here.near.km * 0.621371), route: hereRoute.r })
                : m.interstates_near_me_result({ mi: intFmt.format(Math.max(1, here.near.km * 0.621371)), route: hereRoute.r, state: STATE_NAMES[model.segs[here.near.seg].st] })}
            </p>
            {#if hereArea}<p class="mt-1 text-ink-700">{m.interstates_near_me_area({ pct: pct(hereArea.share) })}</p>{/if}
            {#if hereCover && hereCover.seg < 0}
              <p class="mt-1 text-ink-700">{m.interstates_near_me_none_covered()}</p>
            {:else if hereCover}
              {@const cs = model.segs[hereCover.seg]}
              <p class="mt-1 text-ink-700">
                {m.interstates_near_me_cover({ route: model.routes[cs.ri].r, state: STATE_NAMES[cs.st], mi: intFmt.format(Math.max(1, hereCover.km * 0.621371)) })}
                {#if here.show.seg !== hereCover.seg}<button type="button" class="ml-1 font-semibold text-ink-900 underline underline-offset-2" onclick={showCover}>{m.interstates_near_me_show()}</button>{/if}
              </p>
            {/if}
            <p class="mt-1 text-xs text-ink-500">{m.interstates_near_me_privacy()}</p>
          </div>
        {/if}

        <div class="mt-5 flex items-baseline gap-3">
          <span class="font-serif text-5xl font-black tabular-nums leading-none sm:text-6xl" style="color: {headline > 0 ? TEXT_BLUE : 'var(--color-ink-500)'};">{pct(headline)}</span>
          {#if day < model.now}<span class="font-mono text-xs font-semibold uppercase tracking-wider text-ink-700">{monthLongFmt.format(dayToDate(model, day))}</span>{/if}
        </div>
        <!-- Reserved height, so the controls below don't move as the sentence changes. -->
        <p class="mt-2 min-h-[4lh] text-[length:var(--text-body)] leading-snug text-ink-900" style="text-wrap: pretty;">{subject} {predicate}</p>
        <p class="mt-1 text-xs text-ink-700">{noLevels ? m.interstates_none_counted() : m.interstates_counting({ list: listFmt.format(levelNames) })}</p>
        <dl class="mt-3 grid grid-cols-2 gap-x-4 border-y py-2" style="border-color: var(--color-paper-200);">
          <div>
            <dt class="text-[11px] text-ink-500">{m.interstates_stat_start()}</dt>
            <dd class="font-mono text-sm font-semibold tabular-nums text-ink-900">{pct(then)}</dd>
          </div>
          <div>
            <dt class="text-[11px] text-ink-500">{route ? m.interstates_stat_run() : m.interstates_stat_year({ date: monthFmt.format(dayToDate(model, yearAgo)) })}</dt>
            <dd class="font-mono text-sm font-semibold tabular-nums text-ink-900">{route ? m.interstates_mi({ n: mi(run?.len ?? 0) }) : pct(lastYear)}</dd>
          </div>
        </dl>
      </div>

      <!-- controls, map, the unfolded route, time -->
      <div class="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <div class="mb-3 flex flex-wrap items-end gap-x-5 gap-y-3">
          <fieldset class="min-w-0">
            <legend class="mb-1 text-xs font-semibold text-ink-700">{m.interstates_agreements()}</legend>
            <div class="flex border" style={ctrlBorder}>
              {#each [["tf", m.interstates_mode_tf()], ["any", m.interstates_mode_any()]] as [k, l], i}
                <button type="button" aria-pressed={mode === k} onclick={() => (mode = k as Mode)} class="px-3 py-1.5 text-sm font-semibold {i ? 'border-l' : ''} {mode === k ? 'bg-ink-900 text-white' : 'bg-white text-ink-900 hover:bg-paper-100'}" style={ctrlBorder}>{l}</button>
              {/each}
            </div>
          </fieldset>
          <fieldset class="w-full min-w-0 sm:w-auto">
            <legend class="mb-1 text-xs font-semibold text-ink-700">{m.interstates_count_label()}</legend>
            <div class="flex border" style={ctrlBorder}>
              {#each [["p", m.interstates_level_p()], ["c", m.interstates_level_c()], ["t", m.interstates_level_t()]] as [k, l], i}
                {@const on = lv[k as keyof Levels]}
                <button type="button" aria-pressed={on} onclick={() => (lv = { ...lv, [k]: !on })} class="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap px-2 py-1.5 text-[13px] font-semibold sm:flex-none sm:px-2.5 sm:text-sm {i ? 'border-l' : ''} {on ? 'bg-ink-900 text-white' : 'bg-white text-ink-700 hover:bg-paper-100'}" style={ctrlBorder}>
                  <svg viewBox="0 0 16 16" class="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
                    {#if on}<path d="M3 8.5l3.2 3L13 4.5" />{:else}<rect x="2.5" y="2.5" width="11" height="11" stroke-width="1.5" />{/if}
                  </svg>
                  {l}
                </button>
              {/each}
            </div>
          </fieldset>
          <div class="lg:ml-auto">
            <div class="mb-1 text-xs font-semibold text-ink-700">{m.interstates_legend_title()}</div>
            <ul class="flex h-[34px] items-center gap-x-3 text-sm text-ink-900">
              {#each [[0, m.interstates_legend_none()], [1, m.interstates_legend_one()], [2, m.interstates_legend_two()], [3, m.interstates_legend_three()]] as [k, l]}
                <li class="flex items-center gap-1.5"><span class="inline-block w-5 rounded-full" style="height: {[2, 3.5, 5, 6.5][k as number]}px; background: {rampFor(k as number)};"></span>{l}</li>
              {/each}
            </ul>
          </div>
        </div>

        <div class="relative aspect-[1.1] max-h-[75vh] border sm:aspect-[1.4] lg:aspect-[1.6] lg:max-h-[80vh]" style="border-color: var(--color-paper-200);" bind:clientWidth={mapW}>
          <InterstatesMap
            {model}
            {bits}
            focusRoute={route ? route.r : null}
            {sel}
            bounds={view.b}
            boundsKey={view.key}
            {focusState}
            here={here ? { lon: here.lon, lat: here.lat, pt: here.show.pt } : null}
            label={m.interstates_map_aria()}
            onhover={(h) => (hover = h)}
            onpick={pickSeg}
          />
          <div class="pointer-events-none absolute left-2 top-2 bg-white/90 px-2 py-1 font-mono text-xs font-semibold uppercase tracking-wider text-ink-900">{monthLongFmt.format(dayToDate(model, day))}</div>
          {#if hover && model.segs[hover.seg]}
            {@const s = model.segs[hover.seg]}
            <div
              class="pointer-events-none absolute z-20 max-w-[18rem] border bg-white px-2.5 py-1.5 text-xs text-ink-900 shadow-md"
              style="border-color: var(--color-paper-200); left: {hover.x > mapW - 260 ? hover.x - 14 : hover.x + 14}px; top: {hover.y + 14}px; {hover.x > mapW - 260 ? 'transform: translateX(-100%);' : ''}"
            >
              <div class="mb-0.5 font-semibold">{model.routes[s.ri].r} · {STATE_NAMES[s.st]}</div>
              {@render whoList(hoverWho.filter((w) => w.on), true)}
              {#if routeIdx !== s.ri && model.routes[s.ri].main}<div class="mt-1 text-ink-500">{m.interstates_click_to_unfold({ route: model.routes[s.ri].r })}</div>{/if}
            </div>
          {/if}
        </div>

        <div class="flex min-w-0 flex-col">
        {#if route}
          <div class="order-2 mt-3 border px-3 pb-2 pt-3 lg:order-1" style="border-color: var(--color-paper-200);">
            <div class="mb-1 flex flex-wrap items-baseline justify-between gap-x-4">
              <h2 class="font-serif text-lg font-bold text-ink-900">{m.interstates_unfolded({ route: route.r })}</h2>
              <span class="font-mono text-[11px] uppercase tracking-wider text-ink-700">{ends[0]} → {ends[1]} · {m.interstates_mi({ n: mi(routeLength(route)) })}</span>
            </div>
            {#if headline === 0}
              <p class="py-2 text-sm text-ink-700">
                {m.interstates_route_none({ route: route.r })}
                {#if widest > 0}
                  <button type="button" class="ml-1 font-semibold text-ink-900 underline decoration-ink-500 underline-offset-2" onclick={() => ((mode = "any"), (lv = { ...ALL }))}>{m.interstates_try_widest({ pct: pct(widest) })}</button>
                {/if}
              </p>
            {/if}
            <div class="relative">
              <RouteStrip
                {route}
                {bits}
                highlight={hl
                  ? union((hl.kind === "agency" ? model.agencySegs[hl.idx].map((i) => model!.segs[i]) : route.segs.filter((s) => s.st === (hl as { st: string }).st)).filter((s) => s.ri === routeIdx).map((s) => [s.m0, s.m1]))
                  : pickedSeg && pickedSeg.ri === routeIdx
                    ? [[pickedSeg.m0, pickedSeg.m1]]
                    : []}
                hereM={here && model.segs[here.show.seg].ri === routeIdx ? (model.segs[here.show.seg].m0 + model.segs[here.show.seg].m1) / 2 : null}
                labels={{ p: m.interstates_track_p(), c: m.interstates_track_c(), t: m.interstates_track_t(), mi: m.interstates_mi_unit(), aria: m.interstates_strip_aria({ route: route.r }) }}
              />
            </div>
          </div>
          <div class="order-3 mt-3 lg:hidden">{@render pickedCard()}</div>
        {/if}

        <div class="order-1 mt-4 lg:order-2">
          <CoverageTimeline
            bind:day
            now={model.now}
            {playing}
            onplay={togglePlay}
            dateLabel={monthFmt.format(dayToDate(model, day))}
            valueLabel={pct(headline)}
            ticks={timeTicks}
            labels={{ play: m.interstates_play(), pause: m.interstates_pause(), date: m.interstates_date_aria() }}
          />
        </div>
        </div>
      </div>

      <!-- the picked stretch on wide screens, and what the counting means -->
      <div class="space-y-4 lg:col-start-1 lg:row-start-2">
        <div class="hidden lg:block">{@render pickedCard()}</div>
        <p class="text-xs leading-snug text-ink-700">
          <span class="mr-1 inline-block h-2 w-2 rounded-full align-middle" style="background: {MODEL_COLORS['Task Force Model']};"></span>
          {m.interstates_tf_explainer()}
          <a class="underline decoration-ink-500 underline-offset-2" href={localizeHref("/model/taskforce")}>{m.interstates_tf_more()}</a>
        </p>
        <p class="text-xs leading-snug text-ink-500">{m.interstates_legend_note()}</p>
      </div>
    </div>
  </section>

  <!-- who covers a route, state by state -->
  {#if route}
    <section class="border-t px-4 py-6 sm:px-6" style="border-color: var(--color-paper-200);">
      <div class="mx-auto max-w-[1440px]">
        <h2 class="font-serif text-[length:var(--text-h2)] font-bold text-ink-900">{m.interstates_who_route({ route: route.r })}</h2>
        <p class="mb-4 mt-0.5 text-sm text-ink-700">{m.interstates_who_help()}</p>
        <div class="mb-6 max-w-3xl overflow-x-auto">
          <table class="w-full text-sm tabular-nums">
            <thead>
              <tr class="border-b text-xs text-ink-700" style="border-color: var(--color-paper-200);">
                <th class="py-1.5 pr-2 text-left font-semibold">{m.interstates_col_state()}</th>
                <th class="px-2 py-1.5 text-right font-semibold">{m.interstates_col_miles()}</th>
                <th colspan="2" class="px-2 py-1.5 text-left font-semibold">{m.interstates_col_covered()}</th>
                <th class="px-2 py-1.5 text-right font-semibold">{m.interstates_track_p()}</th>
                <th class="px-2 py-1.5 text-right font-semibold">{m.interstates_track_c()}</th>
                <th class="py-1.5 pl-2 text-right font-semibold">{m.interstates_track_t()}</th>
              </tr>
            </thead>
            <tbody>
              {#each byState as s (s.st)}
                <tr class="border-b" style="border-color: var(--color-paper-100);">
                  <td class="py-1.5 pr-2"><a class="text-ink-900 underline decoration-ink-500 underline-offset-2" href="#who-{s.st}">{STATE_NAMES[s.st]}</a></td>
                  <td class="px-2 py-1.5 text-right font-mono text-ink-700">{intFmt.format(s.mi)}</td>
                  <td class="w-24 py-1.5 pl-2"><span class="block h-2 w-20" style="background: linear-gradient(to right, {RAMP[0]} {s.any}%, var(--color-paper-200) {s.any}%);"></span></td>
                  <td class="w-12 py-1.5 pr-2 text-right font-mono font-semibold text-ink-900">{pct(s.any)}</td>
                  <td class="px-2 py-1.5 text-right font-mono text-ink-700">{lv.p ? pct(s.p) : "–"}</td>
                  <td class="px-2 py-1.5 text-right font-mono text-ink-700">{lv.c ? pct(s.c) : "–"}</td>
                  <td class="py-1.5 pl-2 text-right font-mono text-ink-700">{lv.t ? pct(s.t) : "–"}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        <div class="gap-x-10 md:columns-2">
          {#each routeGroups as g (g.st)}
            <div id="who-{g.st}" class="mb-6 scroll-mt-24 break-inside-avoid">
              <h3 class="flex items-baseline justify-between gap-3 border-b-2 pb-1 font-serif text-base font-bold text-ink-900" style="border-color: var(--color-ink-900);">
                <a class="no-underline hover:underline" href={stateHref(g.st)}>{STATE_NAMES[g.st]}</a>
                <span class="font-mono text-xs font-normal text-ink-700">{m.interstates_state_group({ mi: intFmt.format(g.mi), pct: pct(g.any) })}</span>
              </h3>
              {#if g.items.length}
                <ul>
                  {#each g.items as c (covKey(c))}{@render covererItem(c, true)}{/each}
                </ul>
              {:else}
                <p class="py-1.5 text-sm text-ink-500">{m.interstates_nobody()}</p>
              {/if}
            </div>
          {/each}
        </div>
      </div>
    </section>
  {/if}

  <!-- who covers a state's interstates -->
  {#if focusState}
    <section class="border-t px-4 py-6 sm:px-6" style="border-color: var(--color-paper-200);">
      <div class="mx-auto max-w-[1440px]">
        <div class="flex flex-wrap items-baseline justify-between gap-x-4">
          <h2 class="font-serif text-[length:var(--text-h2)] font-bold text-ink-900">{m.interstates_who_state({ state: STATE_NAMES[focusState] })}</h2>
          <a class="text-sm font-semibold text-ink-900 no-underline hover:underline" href={stateHref(focusState)}>{m.interstates_state_page({ state: STATE_NAMES[focusState] })} →</a>
        </div>
        <p class="mb-3 mt-0.5 text-sm text-ink-700">{m.interstates_who_help()}</p>
        {#if stateCoverers.length}
          <div class="grid gap-x-10 gap-y-4 md:grid-cols-2">
            {#each byLevel(stateCoverers) as g}
              <div class={g.l === "c" ? "md:row-span-2" : ""}>
                <h3 class="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-700">{levelLabel(g.l)}</h3>
                <ul>{#each g.items as c (covKey(c))}{@render covererItem(c, false)}{/each}</ul>
              </div>
            {/each}
          </div>
        {:else}
          <p class="text-sm text-ink-500">{m.interstates_nobody()}</p>
        {/if}
      </div>
    </section>
  {/if}

  <!-- every interstate -->
  <section class="border-t px-4 py-6 sm:px-6" style="border-color: var(--color-paper-200);">
    <div class="mx-auto max-w-[1440px]">
      <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <h2 class="font-serif text-[length:var(--text-h2)] font-bold text-ink-900">{focusState ? m.interstates_table_state({ state: STATE_NAMES[focusState] }) : m.interstates_table_nation()}</h2>
      </div>
      <p class="mt-1 text-sm text-ink-700">{focusState ? m.interstates_table_state_note({ state: STATE_NAMES[focusState] }) : m.interstates_table_note()}</p>
      <div class="mt-3 overflow-x-auto">
        <table class="w-full text-sm tabular-nums">
          <thead>
            <tr class="border-b text-left text-xs text-ink-700" style="border-color: var(--color-paper-200);">
              <th class="py-2 pr-3 font-semibold" aria-sort={ariaSort("route")}><button type="button" class="hover:underline" onclick={() => sortBy("route")}>{m.interstates_col_route()}{sortKey === "route" ? (sortDesc ? " ↓" : " ↑") : ""}</button></th>
              <th class="hidden px-3 py-2 font-semibold md:table-cell">{m.interstates_col_states()}</th>
              <th class="w-[40%] px-2 py-2 font-semibold sm:px-3 md:w-[34%]">{m.interstates_col_along()}</th>
              <th class="px-2 py-2 text-right font-semibold sm:px-3" aria-sort={ariaSort("now")}><button type="button" class="hover:underline" onclick={() => sortBy("now")}>{day < model.now ? monthFmt.format(dayToDate(model, day)) : m.interstates_now()}{sortKey === "now" ? (sortDesc ? " ↓" : " ↑") : ""}</button></th>
              <th class="hidden px-3 py-2 text-right font-semibold sm:table-cell" aria-sort={ariaSort("then")}><button type="button" class="hover:underline" onclick={() => sortBy("then")}>{monthFmt.format(dayToDate(model, yearAgo))}{sortKey === "then" ? (sortDesc ? " ↓" : " ↑") : ""}</button></th>
              <th class="hidden px-3 py-2 text-right font-semibold lg:table-cell" aria-sort={ariaSort("run")}><button type="button" class="hover:underline" onclick={() => sortBy("run")}>{m.interstates_col_run()}{sortKey === "run" ? (sortDesc ? " ↓" : " ↑") : ""}</button></th>
              <th class="hidden py-2 pl-3 text-right font-semibold lg:table-cell" aria-sort={ariaSort("len")}><button type="button" class="hover:underline" onclick={() => sortBy("len")}>{m.interstates_col_length()}{sortKey === "len" ? (sortDesc ? " ↓" : " ↑") : ""}</button></th>
            </tr>
          </thead>
          <tbody>
            {#each sorted as row, i (row.r.r)}
              {#if i === firstZero}
                <tr><td colspan="7" class="pb-1 pt-5 text-xs font-semibold uppercase tracking-wider text-ink-500">{m.interstates_none_on_date({ date: monthFmt.format(dayToDate(model, day)) })}</td></tr>
              {/if}
              <tr
                class="cursor-pointer border-b hover:bg-paper-100 {routeIdx === row.ri ? 'bg-paper-100' : ''} {row.now === 0 ? 'text-ink-500' : ''}"
                style="border-color: var(--color-paper-100);"
                onclick={() => (setFocus({ kind: "route", ri: row.ri }), toTop())}
              >
                <td class="py-1.5 pr-3">
                  <button type="button" class="font-semibold hover:underline {row.now === 0 ? 'text-ink-500' : 'text-ink-900'}" onclick={(e) => (e.stopPropagation(), setFocus({ kind: "route", ri: row.ri }), toTop())}>{row.r.r}</button>
                  <div class="text-[11px] leading-tight text-ink-700 md:hidden">{@render statesList(row.r.states)}</div>
                </td>
                <td class="hidden px-3 py-1.5 text-xs text-ink-700 md:table-cell">{@render statesList(row.r.states)}</td>
                <td class="px-2 py-1.5 sm:px-3">
                  <svg viewBox="0 0 1000 10" preserveAspectRatio="none" class="block h-2.5 w-full" aria-hidden="true">
                    {#each union(row.r.segs.map((s) => [s.m0, s.m1])) as [a, b]}
                      <rect x={(1000 * a) / row.r.len} width={Math.max(2, (1000 * (b - a)) / row.r.len)} y="4" height="2" fill="var(--color-paper-200)" />
                    {/each}
                    {#each row.r.segs as s}
                      {@const k = layerCount(bits[s.i])}
                      {#if k}
                        <rect x={(1000 * s.m0) / row.r.len} width={Math.max(2, (1000 * (s.m1 - s.m0)) / row.r.len)} y={5 - (k + 1)} height={2 * (k + 1)} fill={RAMP[Math.min(k, 3) - 1]} opacity={focusState && s.st !== focusState ? 0.25 : 1} />
                      {/if}
                    {/each}
                  </svg>
                </td>
                <td class="px-2 py-1.5 text-right font-mono font-semibold sm:px-3 {row.now === 0 ? '' : 'text-ink-900'}">{row.now === 0 ? "–" : pct(row.now)}</td>
                <td class="hidden px-3 py-1.5 text-right font-mono sm:table-cell">{row.then === 0 ? "–" : pct(row.then)}</td>
                <td class="hidden px-3 py-1.5 text-right font-mono lg:table-cell">{row.run === 0 ? "–" : m.interstates_mi({ n: mi(row.run) })}</td>
                <td class="hidden py-1.5 pl-3 text-right font-mono lg:table-cell">{m.interstates_mi({ n: mi(row.len) })}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </div>
  </section>
{/if}
