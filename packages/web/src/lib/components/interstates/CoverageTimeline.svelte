<script lang="ts">
  import { RAMP } from "$lib/interstates/colors";

  // Play, a date slider and the share on that date. The map and the number above it carry the change;
  // the slider only picks the date.
  let {
    day = $bindable(),
    now,
    playing,
    onplay,
    dateLabel,
    valueLabel,
    ticks,
    labels,
  }: {
    day: number;
    now: number;
    playing: boolean;
    onplay: () => void;
    dateLabel: string;
    valueLabel: string;
    ticks: { day: number; label: string }[];
    labels: { play: string; pause: string; date: string };
  } = $props();

  const fill = $derived(`${((100 * day) / now).toFixed(2)}%`);
</script>

<div class="flex items-center gap-3">
  <button
    type="button"
    onclick={onplay}
    aria-label={playing ? labels.pause : labels.play}
    class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ink-900 text-white hover:bg-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-500"
  >
    {#if playing}
      <svg viewBox="0 0 20 20" class="h-4 w-4" fill="currentColor" aria-hidden="true"><rect x="5" y="4" width="3" height="12" rx="0.5" /><rect x="12" y="4" width="3" height="12" rx="0.5" /></svg>
    {:else}
      <svg viewBox="0 0 20 20" class="h-4 w-4" fill="currentColor" aria-hidden="true"><path d="M6 4.5v11l9-5.5z" /></svg>
    {/if}
  </button>

  <div class="min-w-0 flex-1">
    <input
      type="range"
      min="0"
      max={now}
      step="1"
      bind:value={day}
      aria-label={labels.date}
      aria-valuetext={dateLabel}
      class="block h-8 w-full cursor-pointer appearance-none bg-transparent"
      style="--fill: {fill}; --fill-color: {RAMP[1]};"
    />
    <div class="relative h-4 font-mono text-[10px] text-ink-500">
      {#each ticks as t, i}
        <span class="absolute whitespace-nowrap {i % 2 && i !== ticks.length - 1 ? 'hidden sm:inline' : ''}" style="left: {(100 * t.day) / now}%; transform: translateX({i === 0 ? '0' : i === ticks.length - 1 ? '-100%' : '-50%'});">{t.label}</span>
      {/each}
    </div>
  </div>

  <div class="min-w-[4.5rem] shrink-0 text-right sm:w-24">
    <div class="font-mono text-xs font-semibold tabular-nums text-ink-900 sm:text-sm">{dateLabel}</div>
    <div class="font-mono text-lg font-bold tabular-nums" style="color: {RAMP[1]};">{valueLabel}</div>
  </div>
</div>

<style>
  /* The track fills in blue up to the thumb. */
  input[type="range"]::-webkit-slider-runnable-track {
    height: 6px;
    border-radius: 9999px;
    background: linear-gradient(to right, var(--fill-color) var(--fill), var(--color-paper-200) var(--fill));
  }
  input[type="range"]::-moz-range-track {
    height: 6px;
    border-radius: 9999px;
    background: var(--color-paper-200);
  }
  input[type="range"]::-moz-range-progress {
    height: 6px;
    border-radius: 9999px;
    background: var(--fill-color);
  }
  input[type="range"]::-webkit-slider-thumb {
    appearance: none;
    width: 22px;
    height: 22px;
    margin-top: -8px;
    border-radius: 50%;
    background: var(--color-ink-900);
    border: 2px solid #ffffff;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
    cursor: pointer;
  }
  input[type="range"]::-moz-range-thumb {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--color-ink-900);
    border: 2px solid #ffffff;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
    cursor: pointer;
  }
</style>
