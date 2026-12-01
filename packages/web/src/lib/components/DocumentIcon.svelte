<script lang="ts">
  // A document with a sheet behind it, drawn to match BallotIcon; decorative unless `label` is given.
  export let label: string | null = null;
  export let size = 16;
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.8"
  stroke-linecap="round"
  stroke-linejoin="round"
  role={label ? "img" : undefined}
  aria-label={label ?? undefined}
  aria-hidden={label ? undefined : "true"}
  class="inline-block shrink-0 align-[-0.15em]"
>
  {#if label}<title>{label}</title>{/if}
  <path d="M8 3.5h10.5a1.5 1.5 0 0 1 1.5 1.5v13" />
  <path d="M14 6.5H5.5A1.5 1.5 0 0 0 4 8v12a1.5 1.5 0 0 0 1.5 1.5h10A1.5 1.5 0 0 0 17 20V9.5z" />
  <path d="M7 11.5h7M7 14.5h7M7 17.5h4.5" />
</svg>
