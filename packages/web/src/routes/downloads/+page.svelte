<script lang="ts">
  import { getLocale } from "$lib/paraglide/runtime";
  import { localizeHref } from "$lib/localizeHref";
  import { m } from "$lib/paraglide/messages.js";
  import { env } from "$env/dynamic/public";
  import { ogImage } from "$lib/ogImage";
  import Gloss from "$lib/components/Gloss.svelte";
  import type { PageData } from "./$types";

  export let data: PageData;

  // Umami custom event (mirrors +layout's trackConversion; no-ops in dev
  // where the script isn't loaded). This page had zero instrumentation
  // before — cut x format x language on every download, plus the license
  // and custom-request links.
  const track = (event: string, data?: Record<string, unknown>) => {
    if (typeof window === "undefined") return;
    const w = window as unknown as {
      umami?: { track?: (e: string, d?: Record<string, unknown>) => void };
    };
    w.umami?.track?.(event, data);
  };

  // Downloadable assets come from the public archive bucket's `-latest-<lang>`
  // copies when configured (PUBLIC_MAP_ASSETS_URL, set by SST), else the bundled
  // /video/ fallback for local dev. The video text is baked per language, so we
  // offer both languages on every page. See scripts/publish-map-assets.mjs (#118).
  const assetBase = env.PUBLIC_MAP_ASSETS_URL;
  const asset = (prefix: string, ext: string, lang: string) =>
    assetBase ? `${assetBase}/${prefix}-latest-${lang}.${ext}` : `/video/${prefix}-${lang}.${ext}`;

  // Preview each cut in the page's own language; offer both as downloads.
  const previewLang = getLocale();
  const DOWNLOAD_LANGS = [
    { lang: "en", label: "English" },
    { lang: "es", label: "Español" },
  ];
  const MP4 = { ext: "mp4", label: () => m.downloads_download_mp4() };
  const GIF = { ext: "gif", label: () => m.downloads_download_gif() };
  const PNG = { ext: "png", label: () => m.downloads_download_image() };

  // The cuts we bake + publish (scripts/bake-map-*.mjs, bake-surge-graphic.mjs,
  // bake-new-agencies-video.mjs, publish-map-assets.mjs):
  //   new-agencies — the week's-signings Reel, rebuilt on every ICE update (#351): mp4 + gif.
  //   map        — the square, map-only clip: mp4 + gif + the peak-data still.
  //   map-trend  — the 9:16 map+trend social cut: mp4 + gif, no still. Its
  //                preview is width-constrained so the tall frame doesn't
  //                dominate the page.
  // `published: false` keeps a baked-but-not-yet-published cut off the page
  // without deleting it (when its `<prefix>-latest-*` assets may not be live on
  // prod yet). Both current cuts are published; set false to stage a future one.
  // The Reel leads the page, above the data, since it's the most current
  // (#363). The rest run newest-first under the data: the since-April
  // network-expansion cut, the vertical map+trend social cut, the square clip.
  const CUTS = [
    {
      prefix: "new-agencies",
      heading: () => m.downloads_reel_heading(),
      note: () => m.downloads_reel_note(),
      videoLabel: () => m.downloads_reel_video_label(),
      formats: [MP4, GIF],
      previewClass: "mx-auto w-full max-w-[320px]",
      published: true,
    },
    {
      prefix: "expansion",
      heading: () => m.downloads_expansion_heading(),
      note: () => m.downloads_expansion_note(),
      videoLabel: () => m.downloads_expansion_video_label(),
      formats: [MP4, GIF],
      previewClass: "mx-auto w-full max-w-[320px]",
      published: true,
    },
    {
      prefix: "map-trend",
      heading: () => m.downloads_vertical_heading(),
      note: () => m.downloads_vertical_note(),
      videoLabel: () => m.downloads_vertical_video_label(),
      formats: [MP4, GIF],
      previewClass: "mx-auto w-full max-w-[320px]",
      published: true,
    },
    {
      prefix: "map",
      heading: () => m.downloads_square_heading(),
      note: () => m.downloads_square_note(),
      videoLabel: () => m.downloads_video_label(),
      formats: [MP4, GIF, PNG],
      previewClass: "w-full",
      published: true,
    },
  ];
  const [LEAD_CUT, ...REST_CUTS] = CUTS.filter((cut) => cut.published);

  $: title = m.downloads_meta_title();
  $: description = m.downloads_meta_description();
  const siteUrl = import.meta.env.PUBLIC_SITE_URL ?? "https://287g.recoveredfactory.net";

  const LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";
  const LICENSE_EMAIL = "davideads@recoveredfactory.net";

  $: asOf = data.snapshotDate
    ? new Intl.DateTimeFormat(getLocale() === "es" ? "es-MX" : "en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      }).format(new Date(data.snapshotDate))
    : null;
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description} />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />
  <meta property="og:image" content={ogImage('downloads.png')} />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="twitter:card" content="summary_large_image" />
  <meta property="twitter:image" content={ogImage('downloads.png')} />
</svelte:head>

<main id="main-content" class="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
  <h1 class="text-2xl font-black text-ink-900 sm:text-4xl">{m.downloads_heading()}</h1>

  <div class="prose-editorial mt-6 sm:mt-8">
    <p><Gloss text={m.downloads_intro()} /></p>
    <p><a href={localizeHref("/connect")}>{m.downloads_connect_link()}</a> →</p>
  </div>

  {#snippet cutSection(cut: (typeof CUTS)[number])}
    <section class="mt-10 sm:mt-12">
      <h2 class="font-serif text-xl font-bold text-ink-900 sm:text-2xl">{cut.heading()}</h2>
      <p class="mt-2 text-sm text-ink-500">{cut.note()}</p>

      <figure class="mt-4">
        <video
          class="{cut.previewClass} rounded-lg border border-paper-200 shadow-sm"
          src={asset(cut.prefix, "mp4", previewLang)}
          autoplay
          loop
          muted
          playsinline
          aria-label={cut.videoLabel()}
        ></video>
      </figure>

      <div class="mt-4 space-y-4">
        {#each DOWNLOAD_LANGS as { lang, label }}
          <div>
            <p class="text-xs font-semibold uppercase tracking-wider text-ink-500">{label}</p>
            <div class="mt-2 flex flex-wrap gap-3">
              {#each cut.formats as fmt}
                <a
                  href={asset(cut.prefix, fmt.ext, lang)}
                  download
                  on:click={() => track("usemap_download", { cut: cut.prefix, format: fmt.ext, lang })}
                  class={fmt.ext === "mp4"
                    ? "inline-flex items-center gap-2 rounded bg-ink-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-500"
                    : "inline-flex items-center gap-2 rounded border border-paper-200 bg-paper-50 px-5 py-2.5 text-sm font-semibold text-ink-900 hover:border-ink-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-500"}
                >
                  {fmt.label()}
                </a>
              {/each}
            </div>
          </div>
        {/each}
      </div>
    </section>
  {/snippet}

  {@render cutSection(LEAD_CUT)}

  <!-- The data behind the map: written by the pipeline next to agency_index.json -->
  <section class="mt-10 sm:mt-12">
    <h2 class="font-serif text-xl font-bold text-ink-900 sm:text-2xl">{m.downloads_data_heading()}</h2>
    <p class="mt-2 text-sm text-ink-700">{m.downloads_data_intro()}</p>
    <div class="mt-4 flex flex-wrap gap-3">
      <a
        href="/data/dist/downloads/287g-agencies-latest.csv"
        download
        on:click={() => track("usemap_download", { cut: "data", format: "csv" })}
        class="inline-flex items-center gap-2 rounded bg-ink-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-500"
      >{m.downloads_data_csv()}</a>
      <a
        href="/data/dist/downloads/287g-agencies-data-dictionary.csv"
        download
        on:click={() => track("usemap_download", { cut: "data-dictionary", format: "csv" })}
        class="inline-flex items-center gap-2 rounded border border-paper-200 bg-paper-50 px-5 py-2.5 text-sm font-semibold text-ink-900 hover:border-ink-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-500"
      >{m.downloads_data_dictionary()}</a>
    </div>
    <p class="mt-3 text-xs text-ink-500">{m.downloads_data_note()}</p>
  </section>

  <!-- The rest of the cuts, newest-first (see the CUTS table above) -->
  {#each REST_CUTS as cut}
    {@render cutSection(cut)}
  {/each}

  <div class="mt-8">
    <p class="text-sm text-ink-500">{m.downloads_download_note()}</p>
    <p class="mt-2 text-sm text-ink-500">{m.downloads_aspect_note()}</p>
    {#if asOf}
      <p class="mt-2 text-xs italic text-ink-500">{m.downloads_asof({ date: asOf })}</p>
    {/if}
  </div>

  <!-- License -->
  <div class="prose-editorial mt-8 sm:mt-10">
    <h2 class="font-serif text-xl font-bold text-ink-900 sm:text-2xl">{m.downloads_license_heading()}</h2>
    <p class="mt-3">
      {m.downloads_license_body_prefix()}
      <a href={LICENSE_URL} target="_blank" rel="noreferrer" on:click={() => track("usemap_license_click")}>{m.downloads_license_link()}</a>
      {m.downloads_license_body_suffix()}
    </p>
    <p class="mt-3">{m.downloads_license_ask()}</p>

    <h2 class="mt-8 font-serif text-xl font-bold text-ink-900 sm:mt-10 sm:text-2xl">{m.downloads_custom_heading()}</h2>
    <p class="mt-3">
      {m.downloads_custom_body_prefix()}
      <a href="mailto:{LICENSE_EMAIL}" on:click={() => track("usemap_custom_request_click")}>{m.downloads_custom_link()}</a>
      {m.downloads_custom_body_suffix()}
    </p>
  </div>

  <p class="mt-10">
    <a href={localizeHref("/")} class="text-sm font-semibold text-ink-900 hover:underline">{m.downloads_back_to_map()}</a>
  </p>
</main>
