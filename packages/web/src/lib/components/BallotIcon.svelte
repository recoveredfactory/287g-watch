<script lang="ts">
  // A ballot going into a box; decorative unless `label` is given.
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
  <path d="M7.5 13V3.5h9V13" />
  <path d="M9.8 8.3l1.6 1.6 3-3.2" />
  <path d="M4 13h16v7.5H4z" />
  <path d="M2.5 13h19" />
</svg>
