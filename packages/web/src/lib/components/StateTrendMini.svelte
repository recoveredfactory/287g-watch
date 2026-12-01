<script lang="ts">
  // Small slope chart: each model's count in the first month and the latest, on one
  // per-state-normalized axis, with colored values at both ends that tie each line
  // back to its model (and to the topline counts).
  export let series: { jail: number[]; taskforce: number[]; wso: number[] };
  export let startLabel = "";
  export let endLabel = "";
  export let label = "";

  // Bright stroke + dark text tint + mini code per model (matches $lib/colors).
  const LINES = [
    { key: "wso", code: "WSO", stroke: "#70A263", text: "#2F4A22" },
    { key: "taskforce", code: "TFM", stroke: "#59A7E6", text: "#1A4A7A" },
    { key: "jail", code: "JEM", stroke: "#C87899", text: "#6B1F33" },
  ] as const;

  const W = 150;
  const H = 80;
  // Slope chart: each model's count in the first month and the latest, joined
  // by a straight line, with a square at both ends and the values beside them.
  const PAD = { t: 8, r: 38, b: 20, l: 22 };
  const plotW = W - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;
  const yAt = (v: number, max: number) => PAD.t + (1 - v / max) * plotH;

  $: max = Math.max(1, ...series.jail, ...series.taskforce, ...series.wso);

  $: lines = LINES.map((l) => {
    const vals = series[l.key];
    const first = vals[0] ?? 0;
    const final = vals[vals.length - 1] ?? 0;
    return { ...l, has: vals.some((v) => v > 0), first, final, y0: yAt(first, max), y1: yAt(final, max) };
  });

  // Nudge labels on one side apart (keeping vertical order) so close values don't collide.
  const spread = <T extends { y: number }>(items: T[]): T[] => {
    const out = [...items].sort((a, b) => a.y - b.y);
    for (let i = 1; i < out.length; i++) if (out[i].y - out[i - 1].y < 9) out[i] = { ...out[i], y: out[i - 1].y + 9 };
    // Keep the run above the month labels: if it spilled below the baseline, slide it all back up.
    const over = (out[out.length - 1]?.y ?? 0) - (PAD.t + plotH);
    return over > 0 ? out.map((o) => ({ ...o, y: o.y - over })) : out;
  };
  $: startLabels = spread(lines.filter((l) => l.has).map((l) => ({ text: l.text, value: l.first, y: l.y0 })));
  $: endLabels = spread(lines.filter((l) => l.has).map((l) => ({ text: l.text, code: l.code, final: l.final, y: l.y1 })));
</script>

<svg viewBox="0 0 {W} {H}" class="block h-full w-full" role="img" aria-label={label} preserveAspectRatio="xMidYMid meet">
  <!-- zero baseline and the month at each end -->
  <line x1={PAD.l} y1={PAD.t + plotH} x2={PAD.l + plotW} y2={PAD.t + plotH} stroke="#DBDDE1" stroke-width="0.9" />
  <text x={PAD.l} y={H - 2} text-anchor="middle" fill="#5A6068" style="font-size:6.5px;">{startLabel}</text>
  <text x={PAD.l + plotW} y={H - 2} text-anchor="middle" fill="#5A6068" style="font-size:6.5px;">{endLabel}</text>

  {#each lines as l}
    {#if l.has}
      <line x1={PAD.l} y1={l.y0} x2={PAD.l + plotW} y2={l.y1} stroke={l.stroke} stroke-width="1.4" stroke-linecap="round" />
    {/if}
  {/each}
  <!-- squares at both ends, like the legend swatches -->
  {#each lines as l}
    {#if l.has}
      <rect x={PAD.l - 2.6} y={l.y0 - 2.6} width="5.2" height="5.2" rx="0.8" fill={l.stroke} stroke="#FDFDFD" stroke-width="0.7" />
      <rect x={PAD.l + plotW - 2.6} y={l.y1 - 2.6} width="5.2" height="5.2" rx="0.8" fill={l.stroke} stroke="#FDFDFD" stroke-width="0.7" />
    {/if}
  {/each}

  {#each startLabels as s}
    <text x={PAD.l - 5} y={s.y + 2.3} text-anchor="end" fill={s.text} style="font-size:6.5px; font-weight:700;">{s.value}</text>
  {/each}
  {#each endLabels as e}
    <text x={PAD.l + plotW + 5} y={e.y + 2.3} fill={e.text} style="font-size:6.5px; font-weight:700;">{e.code} {e.final}</text>
  {/each}
</svg>
