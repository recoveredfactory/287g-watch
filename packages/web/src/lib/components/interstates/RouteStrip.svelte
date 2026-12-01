<script lang="ts">
  import { union, PATROL, COUNTY, TOWN, km100ToMi, type Route } from "$lib/interstates/model";
  import { RAMP } from "$lib/interstates/colors";

  let {
    route,
    bits,
    highlight,
    hereM,
    labels,
  }: {
    route: Route;
    bits: Uint8Array;
    highlight: [number, number][];
    hereM: number | null;
    labels: { p: string; c: string; t: string; mi: string; aria: string };
  } = $props();

  let W = $state(0);
  const narrow = $derived(W < 520);
  const GUT = $derived(narrow ? 96 : 104);
  const R = 10;
  const TH = 12;
  const ROWS = $derived.by(() => {
    const p = { y: 24, h: TH };
    const c = { y: p.y + TH + 4, h: TH };
    const t = { y: c.y + TH + 4, h: TH };
    const st = { y: t.y + TH + 6, h: 16 };
    const axis = st.y + st.h + 4;
    return { p, c, t, st, axis, H: axis + 14 };
  });
  const x = (m: number) => GUT + (m / route.len) * Math.max(1, W - GUT - R);

  const road = $derived(union(route.segs.map((s) => [s.m0, s.m1])));
  const tracks = $derived.by(() => {
    const pick = (bit: number) => union(route.segs.filter((s) => bits[s.i] & bit).map((s) => [s.m0, s.m1]));
    return { p: pick(PATROL), c: pick(COUNTY), t: pick(TOWN) };
  });
  const stateBand = $derived(
    route.states.map((st, k) => {
      const spans = union(route.segs.filter((s) => s.st === st).map((s) => [s.m0, s.m1]));
      const big = spans.reduce<[number, number] | null>((b, s) => (!b || s[1] - s[0] > b[1] - b[0] ? s : b), null);
      return { st, spans, label: big, k };
    }),
  );
  // Biggest cities first; a label goes in only where it doesn't collide with one already placed.
  const cityLabels = $derived.by(() => {
    if (!W) return [];
    const placed: { x: number; w: number; name: string; tick: number }[] = [];
    for (const c of [...route.cities].sort((a, b) => a.rank - b.rank)) {
      if (c.rank > (narrow ? 2 : 3)) continue;
      const w = c.name.length * 6.1 + 6;
      const l = Math.max(GUT, Math.min(W - R - w, x(c.m) - w / 2));
      if (placed.some((p) => l < p.x + p.w + 4 && l + w + 4 > p.x)) continue;
      placed.push({ x: l, w, name: c.name, tick: x(c.m) });
      if (placed.length >= (narrow ? 4 : 12)) break;
    }
    return placed;
  });
  const axisTicks = $derived.by(() => {
    const miles = km100ToMi(route.len);
    const px = Math.max(1, W - GUT - R);
    const step = [25, 50, 100, 200, 250, 500, 1000].find((s) => (px / miles) * s >= (narrow ? 70 : 90)) ?? 1000;
    const out: { v: number; x: number }[] = [];
    for (let v = 0; v <= miles; v += step) out.push({ v, x: x(v * 16.09344) });
    return out;
  });
</script>

<div bind:clientWidth={W} class="w-full select-none">
  {#if W}
    <svg width={W} height={ROWS.H} class="block" role="img" aria-label={labels.aria}>
      {#each cityLabels as c}
        <text x={c.x + c.w / 2} y={ROWS.p.y - 10} text-anchor="middle" class="fill-ink-700 text-[11px]">{c.name}</text>
        <line x1={c.tick} x2={c.tick} y1={ROWS.p.y - 7} y2={ROWS.p.y - 1} stroke="var(--color-ink-500)" stroke-width="1" />
      {/each}

      {#each ["p", "c", "t"] as const as k}
        {@const r = ROWS[k]}
        <text x={GUT - 8} y={r.y + r.h / 2} text-anchor="end" dominant-baseline="central" class="fill-ink-700 text-[11px]">{labels[k]}</text>
        {#each road as [a, b]}
          <rect x={x(a)} y={r.y} width={Math.max(1, x(b) - x(a))} height={r.h} fill="var(--color-paper-100)" />
        {/each}
        {#each tracks[k] as [a, b]}
          <rect x={x(a)} y={r.y} width={Math.max(1, x(b) - x(a))} height={r.h} fill={RAMP[0]} />
        {/each}
      {/each}
      {#each highlight as [a, b]}
        <rect x={x(a) - 1} y={ROWS.p.y - 2} width={Math.max(2, x(b) - x(a) + 2)} height={ROWS.t.y + ROWS.t.h - ROWS.p.y + 4} fill="none" stroke="var(--color-ink-900)" stroke-width="2" />
      {/each}

      {#each stateBand as s}
        {#each s.spans as [a, b]}
          <rect x={x(a)} y={ROWS.st.y} width={Math.max(1, x(b) - x(a))} height={ROWS.st.h} fill={s.k % 2 ? "var(--color-paper-100)" : "var(--color-paper-200)"} />
        {/each}
        {#if s.label && x(s.label[1]) - x(s.label[0]) > 20}
          <text x={(x(s.label[0]) + x(s.label[1])) / 2} y={ROWS.st.y + ROWS.st.h / 2} text-anchor="middle" dominant-baseline="central" class="fill-ink-900 text-[10px] font-semibold">{s.st}</text>
        {/if}
      {/each}

      {#each axisTicks as t, i}
        <text x={t.x} y={ROWS.axis + 8} text-anchor={i === 0 ? "start" : "middle"} class="fill-ink-500 font-mono text-[10px]">{i === 0 ? `0 ${labels.mi}` : t.v}</text>
      {/each}

      {#if hereM !== null}
        <path d="M{x(hereM)},{ROWS.p.y - 2} l-5,-8 h10 z" fill="var(--color-ink-900)" stroke="#fff" stroke-width="1.5" />
      {/if}
    </svg>
  {/if}
</div>
