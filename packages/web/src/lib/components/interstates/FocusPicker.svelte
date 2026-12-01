<script lang="ts">
  import { TEXT_BLUE } from "$lib/interstates/colors";

  type Option = { kind: "route" | "state"; key: string; label: string; sub: string; main: boolean; share: number };
  let {
    options,
    current,
    onchoose,
    onclear,
    fmtShare,
    labels,
    big = false,
  }: {
    options: Option[];
    current: string | null;
    onchoose: (o: Option) => void;
    onclear: () => void;
    fmtShare: (v: number) => string;
    labels: { label: string; placeholder: string; change: string; clear: string; none: string; noCoverage: string };
    // The page's main control: taller, with a larger label and type.
    big?: boolean;
  } = $props();

  let q = $state("");
  let open = $state(false);
  let active = $state(0);
  let input: HTMLInputElement;
  const id = "interstates-picker";

  const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]/g, "");
  const routes = $derived(options.filter((o) => o.kind === "route"));
  const states = $derived(options.filter((o) => o.kind === "state"));
  // "I-", "i4", "interstate 44" and bare numbers look for routes; anything else looks for states.
  const results = $derived.by(() => {
    const n = norm(q);
    if (!n) return routes.filter((o) => o.main);
    const r = n.match(/^(?:interstate|i)?(\d*)$/);
    if (r) {
      const digits = r[1];
      const hits = routes.filter((o) => (digits ? o.key.slice(2).startsWith(digits) : o.main));
      return n === "i" ? [...hits, ...states.filter((o) => norm(o.label).startsWith("i"))] : hits;
    }
    return states.filter((o) => norm(o.label).includes(n) || norm(o.key) === n);
  });

  function choose(o: Option | undefined) {
    if (!o) return;
    onchoose(o);
    q = "";
    open = false;
    input?.blur();
  }
  function key(e: KeyboardEvent) {
    if (e.key === "ArrowDown") {
      open = true;
      active = Math.min(results.length - 1, active + 1);
      e.preventDefault();
    } else if (e.key === "ArrowUp") {
      active = Math.max(0, active - 1);
      e.preventDefault();
    } else if (e.key === "Enter") {
      choose(results[active]);
      e.preventDefault();
    } else if (e.key === "Escape") {
      open = false;
    } else if (e.key === "Backspace" && !q && current) {
      onclear();
    }
  }
</script>

<div class="relative">
  <label for="{id}-input" class="mb-1.5 block font-semibold {big ? 'text-sm text-ink-900' : 'text-xs text-ink-700'}">{labels.label}</label>
  <div
    class="flex {big ? 'h-[46px]' : 'h-[38px]'} items-center gap-1.5 border bg-white pl-1.5 pr-2 focus-within:ring-2 focus-within:ring-ink-500"
    style="border-color: color-mix(in srgb, var(--color-ink-500) 45%, transparent);"
  >
    {#if current}
      <span class="flex shrink-0 items-center gap-1 bg-ink-900 py-0.5 pl-2 pr-1 text-sm font-semibold text-white">
        {current}
        <button type="button" class="flex h-5 w-5 items-center justify-center hover:bg-white/20" aria-label={labels.clear} onclick={onclear}>
          <svg viewBox="0 0 12 12" class="h-3 w-3" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" /></svg>
        </button>
      </span>
    {/if}
    <input
      bind:this={input}
      id="{id}-input"
      type="text"
      role="combobox"
      aria-expanded={open}
      aria-controls="{id}-list"
      aria-activedescendant={open && results[active] ? `${id}-${active}` : undefined}
      autocomplete="off"
      placeholder={current ? labels.change : labels.placeholder}
      class="h-full min-w-0 flex-1 bg-transparent px-1.5 {big ? 'text-base' : 'text-sm'} text-ink-900 placeholder:text-ink-500 focus:outline-none"
      bind:value={q}
      oninput={() => ((open = true), (active = 0))}
      onfocus={() => (open = true)}
      onblur={() => setTimeout(() => (open = false), 150)}
      onkeydown={key}
    />
  </div>
  {#if open}
    <ul id="{id}-list" role="listbox" class="absolute left-0 z-30 mt-1 max-h-80 w-[min(26rem,calc(100vw-2rem))] overflow-y-auto border bg-white py-1 text-sm shadow-lg" style="border-color: var(--color-paper-200);">
      {#each results as o, i (o.kind + o.key)}
        <li
          id="{id}-{i}"
          role="option"
          aria-selected={i === active}
          class="grid cursor-pointer grid-cols-[4.5rem_minmax(0,1fr)_auto] items-baseline gap-x-3 px-3 py-1.5 {i === active ? 'bg-paper-100' : ''}"
          onmousedown={(e) => (e.preventDefault(), choose(o))}
          onmouseenter={() => (active = i)}
        >
          <span class="font-semibold {o.share > 0 ? 'text-ink-900' : 'text-ink-500'} {o.kind === 'state' ? 'col-span-2' : ''}">{o.label}</span>
          {#if o.kind === "route"}<span class="truncate text-xs text-ink-500">{o.sub}</span>{/if}
          {#if o.share > 0}
            <span class="font-mono text-xs font-semibold tabular-nums" style="color: {TEXT_BLUE};">{fmtShare(o.share)}</span>
          {:else}
            <span class="text-xs italic text-ink-500">{labels.noCoverage}</span>
          {/if}
        </li>
      {:else}
        <li class="px-3 py-1.5 text-ink-500">{labels.none}</li>
      {/each}
    </ul>
  {/if}
</div>
