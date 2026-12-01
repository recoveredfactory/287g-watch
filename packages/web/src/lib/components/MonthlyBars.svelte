<script lang="ts">
  import { getLocale } from "$lib/paraglide/runtime";
  import { completeMonths, type DataSpan } from "$lib/ddpStats";

  export let byMonth: Record<string, number>;
  export let color: string;
  export let label: string;
  export let span: DataSpan;

  const localeTag = getLocale() === "es" ? "es-MX" : "en-US";
  const intFmt = new Intl.NumberFormat(localeTag);
  const monthFmt = new Intl.DateTimeFormat(localeTag, { month: "long", year: "numeric", timeZone: "UTC" });

  $: months = completeMonths(span);
  $: counts = months.map((ym) => byMonth[ym] ?? 0);
  $: max = Math.max(0, ...counts);
  $: peak = counts.indexOf(max);
  $: last = counts.length - 1;
  // The latest month gets its value too, unless its label would land on the peak's: within a
  // label's width of it (about six bars on a phone) and nearly as tall, so the two sit at one height.
  $: collide = last - peak < 6 && counts[last] / max > 0.9;
  $: labeled = new Set(max > 0 ? (peak === last || collide ? [peak] : [peak, last]) : []);
</script>

<div role="img" aria-label={label}>
  <!-- pt-4 keeps room above the tallest bar for its label. -->
  <div class="flex h-40 items-end gap-px pt-4 sm:h-48">
    {#each months as ym, i (ym)}
      {@const count = counts[i]}
      {@const pct = max > 0 ? (count / max) * 100 : 0}
      <div class="relative h-full flex-1" title="{monthFmt.format(new Date(`${ym}-01T00:00:00Z`))}: {intFmt.format(count)}">
        <div class="absolute inset-x-0 bottom-0 rounded-t-[1px] opacity-70" style="height: {count > 0 ? Math.max(pct, 1) : 0}%; background: {color};"></div>
        {#if labeled.has(i)}
          <!-- Centered on its bar, except near an edge, where it hangs inward so it isn't clipped. -->
          <span
            class="absolute whitespace-nowrap font-mono text-[11px] font-semibold tabular-nums text-ink-900 {i >= months.length - 4
              ? 'right-0'
              : i < 4
                ? 'left-0'
                : 'left-1/2 -translate-x-1/2'}"
            style="bottom: calc({pct}% + 2px);"
          >{intFmt.format(count)}</span>
        {/if}
      </div>
    {/each}
  </div>
  <div class="mt-1 flex gap-px">
    {#each months as ym (ym)}
      <span class="flex-1 overflow-visible whitespace-nowrap font-mono text-[10px] leading-none text-ink-500">{ym.endsWith("-01") ? ym.slice(0, 4) : ""}</span>
    {/each}
  </div>
</div>
