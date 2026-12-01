<script lang="ts">
  import "@fontsource/bitter/700.css";
  import "@fontsource/bitter/900.css";
  import "@fontsource/inter/400.css";
  import "@fontsource/inter/500.css";
  import "@fontsource/inter/600.css";
  import "@fontsource/inter/700.css";
  import "../app.css";
  import { navigating, page } from "$app/stores";
  import { onMount } from "svelte";
  import { m } from "$lib/paraglide/messages.js";
  import LanguageSwitcher from "$lib/components/LanguageSwitcher.svelte";
  import CommandPalette from "$lib/components/CommandPalette.svelte";
  import {
    getLocale,
    locales,
    deLocalizeHref,
    cookieName as localeCookieName,
    cookieMaxAge as localeCookieMaxAge,
    type Locale,
  } from "$lib/paraglide/runtime";
  import { localizeHref } from "$lib/localizeHref";

  function rememberLocale(target: Locale) {
    if (typeof document === "undefined") return;
    document.cookie = `${localeCookieName}=${target}; path=/; max-age=${localeCookieMaxAge}; samesite=lax`;
  }

  function hasLocaleCookie(): boolean {
    if (typeof document === "undefined") return false;
    return document.cookie.split(";").some((c) => c.trim().startsWith(`${localeCookieName}=`));
  }

  const siteName = "287(g) Watch";

  // Build timestamp, frozen at build time via Vite `define` (vite.config.ts) —
  // a quiet "last deployed" flag in the footer. A data-refresh run that
  // redeploys bumps it. UTC, minute precision: "2026-06-14 03:47 UTC".
  const buildStamp = `${__BUILD_TIME__.slice(0, 10)} ${__BUILD_TIME__.slice(11, 16)} UTC`;

  const stage = (import.meta.env.PUBLIC_STAGE || "local").toString();
  const isProdStage = stage === "prod" || stage === "production";
  const faviconHref = isProdStage ? "/favicon.svg" : "/favicon-staging.svg";

  // Umami analytics: load on deployed stages (prod + staging), skip local dev.
  const umamiEnabled = stage !== "local";

  $: locale = getLocale();
  $: isEs = locale === "es";

  $: fromPath = String($navigating?.from?.url?.pathname || "/");
  $: toPath = String($navigating?.to?.url?.pathname || "/");
  $: isNavigating = Boolean($navigating) && fromPath !== toPath;

  // Un-localized path used for hreflang alternates and the language toggle
  $: basePath = deLocalizeHref($page.url.pathname);
  $: origin = $page.url.origin;

  // The /video/* routes are bare fixed-size canvases baked into social assets
  // (#167 national video, the surge email/social graphic) — they must render
  // with no site chrome (header, footer, banners, source notice) so the capture
  // is clean. Suppress all of that here rather than stripping the DOM in the
  // bake scripts.
  $: isVideoRoute = basePath === "/video/national" || basePath.startsWith("/video/");

  // Trailing slash stripped so hreflang/canonical match the sitemap and the
  // bare-path redirect, which both emit /en — not /en/.
  function hrefFor(targetLocale: Locale) {
    const href = localizeHref(basePath, { locale: targetLocale });
    return href.length > 1 ? href.replace(/\/$/, "") : href;
  }

  // Phones: the nav is one sideways-scrolling row, so bring the current
  // page's link into view (e.g. Downloads, at the far end). Runs on load and
  // on every navigation; desktop rows don't overflow, so it's a no-op there.
  function scrollActiveIntoView(node: HTMLElement, _path: string) {
    const reveal = () => {
      const a = node.querySelector<HTMLElement>('[aria-current="page"]');
      if (!a || node.scrollWidth <= node.clientWidth) return;
      const left = a.offsetLeft - node.offsetLeft;
      const right = left + a.offsetWidth;
      if (left < node.scrollLeft || right > node.scrollLeft + node.clientWidth - 40) {
        node.scrollLeft = Math.max(0, left - 16);
      }
    };
    requestAnimationFrame(reveal);
    return { update: () => requestAnimationFrame(reveal) };
  }

  // Active-tab matcher for the header nav. "/" only matches the home page
  // exactly; other paths match the page itself plus any nested route.
  const isNavActive = (href: string, current: string): boolean =>
    href === "/" ? current === "/" : current === href || current.startsWith(href + "/");

  function trackConversion(event: string) {
    if (typeof window === "undefined") return;
    const w = window as unknown as { umami?: { track?: (e: string) => void } };
    w.umami?.track?.(event);
  }

  // Language-mismatch banner: offers to switch when the browser's preferred
  // language differs from the URL locale. Dismissed once, never returns.
  const MISMATCH_KEY = "rf-lang-mismatch-dismissed-v1";
  let mismatchTarget: Locale | null = null;

  // No expiry date on purpose: the previous promo's timer lapsed silently and
  // left this slot dark for a month.
  // The strip promotes the interstates map (David 11/20), in place of the
  // Immigration Daybook promo (daybook_promo_* keys kept for its return).
  // Hidden on the map page itself.
  const PROMO_KEY = "rf-interstates-promo-dismissed-v1";
  $: promoHref = localizeHref("/interstates");
  $: onPromoPage = basePath === "/interstates";
  let promoVisible = false;

  onMount(() => {
    promoVisible = !sessionStorage.getItem(PROMO_KEY);
    if (promoVisible && !onPromoPage) trackConversion("interstates_promo_impression");

    if (localStorage.getItem(MISMATCH_KEY)) return;
    if (hasLocaleCookie()) return; // user has already expressed a preference
    const browserLang = (navigator.language || "en").split("-")[0].toLowerCase();
    if (browserLang === locale) return;
    if (!(locales as readonly string[]).includes(browserLang)) return;
    mismatchTarget = browserLang as Locale;
  });

  function dismissMismatch() {
    mismatchTarget = null;
    try {
      localStorage.setItem(MISMATCH_KEY, "1");
    } catch {}
  }

  function dismissPromo() {
    promoVisible = false;
    try {
      sessionStorage.setItem(PROMO_KEY, "1");
    } catch {}
  }
</script>

<svelte:head>
  <meta name="application-name" content={siteName} />
  <link rel="icon" type="image/svg+xml" href={faviconHref} />
  <link rel="canonical" href="{origin}{hrefFor(locale)}" />
  {#each locales as l}
    <link rel="alternate" hreflang={l} href="{origin}{hrefFor(l)}" />
  {/each}
  <link rel="alternate" hreflang="x-default" href="{origin}{hrefFor('en')}" />
  {#if umamiEnabled}
    <script
      defer
      src="https://cloud.umami.is/script.js"
      data-website-id="5e257c41-7b94-419c-8f4a-d1ce88f7d112"
    ></script>
  {/if}
</svelte:head>

<a
  href="#main-content"
  class="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded focus:bg-paper-50 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:shadow-lg focus:ring-2 focus:ring-ink-900"
>
  {m.skip_to_main()}
</a>

<div
  class={`page-fade ${isNavigating ? "page-fade--loading" : ""}`}
  style:--staging-banner-height={isProdStage ? "0px" : "28px"}
>
  {#if !isProdStage && !isVideoRoute}
    <div
      class="sticky top-0 z-[60] flex items-center justify-center gap-2 bg-red-600 px-4 py-1 text-center text-xs font-semibold uppercase tracking-wider text-white"
      role="alert"
      aria-label={m.staging_banner_aria()}
      style="height: var(--staging-banner-height);"
    >
      <span>{m.staging_banner()}</span>
      <span aria-hidden="true">•</span>
      <code class="font-mono normal-case tracking-normal">{stage}</code>
    </div>
  {/if}
  {#if mismatchTarget && !isVideoRoute}
    <div
      class="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b px-4 py-2 text-center text-sm"
      style="border-color: var(--color-paper-200); background: var(--color-paper-100); color: var(--color-ink-900);"
      role="region"
      aria-label={mismatchTarget === "es" ? "Sugerencia de idioma" : "Language suggestion"}
    >
      {#if mismatchTarget === "es"}
        <span>¿Prefieres esta página en español?</span>
        <a
          href={hrefFor("es")}
          on:click={() => rememberLocale("es")}
          data-sveltekit-reload
          class="font-semibold underline underline-offset-2"
          style="color: var(--color-ink-900);"
        >Sí, cambiar</a>
        <button
          type="button"
          on:click={dismissMismatch}
          class="text-xs underline underline-offset-2"
          style="color: var(--color-ink-500);"
        >No, gracias</button>
      {:else}
        <span>Prefer this page in English?</span>
        <a
          href={hrefFor("en")}
          on:click={() => rememberLocale("en")}
          data-sveltekit-reload
          class="font-semibold underline underline-offset-2"
          style="color: var(--color-ink-900);"
        >Yes, switch</a>
        <button
          type="button"
          on:click={dismissMismatch}
          class="text-xs underline underline-offset-2"
          style="color: var(--color-ink-500);"
        >No thanks</button>
      {/if}
    </div>
  {/if}
  {#if promoVisible && !onPromoPage && !isVideoRoute}
    <div
      class="flex items-center justify-center gap-2 px-4 py-2 text-center text-sm text-white sm:gap-3"
      style="background-color: #2c2c2c;"
      role="region"
      aria-label={m.interstates_promo_aria()}
    >
      <a
        href={promoHref}
        on:click={() => trackConversion("interstates_promo_click")}
        class="text-white no-underline hover:no-underline"
      >
        <span class="text-white/85">{m.interstates_promo_text()}</span>
        <span
          class="ml-1.5 whitespace-nowrap font-semibold underline decoration-2 underline-offset-4"
          style="text-decoration-color: #BE6079;"
        >{m.interstates_promo_cta()} →</span>
      </a>
      <button
        on:click={dismissPromo}
        aria-label={m.rf_banner_dismiss()}
        class="-my-2 flex h-11 w-11 shrink-0 items-center justify-center rounded text-white/50 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="h-4 w-4" aria-hidden="true">
          <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z"/>
        </svg>
      </button>
    </div>
  {/if}
  {#if !isVideoRoute}
  <header
    class="sticky z-50 border-b backdrop-blur"
    style="top: var(--staging-banner-height); background-color: var(--color-paper-100); border-color: var(--color-paper-200);"
  >
    <div class="mx-auto max-w-6xl px-4 sm:px-6">
      <!-- Mobile: two rows (logo+lang / nav links). Desktop: single row.
           The language-switcher markup itself lives once, in
           lib/components/LanguageSwitcher.svelte — rendered at both
           positions below so there's one source of truth for the links even
           though the layout needs two different visual slots for it across
           breakpoints. (A local {#snippet} would be the more idiomatic
           Svelte 5 way to do this, but this file still uses the legacy
           <slot/> API for its own children, and the two can't mix in one
           component — a real subcomponent sidesteps that without forcing a
           full runes-mode migration of this already-large layout file.) -->
      <div class="py-3 sm:flex sm:min-h-14 sm:items-center sm:py-2">

        <!-- Row 1 on mobile: logo + inline search + lang switcher (lang
             switcher uses ml-auto to push right now that there are 3 items —
             justify-between doesn't work cleanly with 3 children, it'd float
             the middle one away from the logo instead of clustering left). -->
        <div class="flex items-center sm:contents">
          <a
            href={localizeHref("/")}
            class="shrink-0 font-serif text-base font-bold tracking-tight no-underline hover:no-underline sm:text-lg"
            style="color: var(--color-ink-900);"
          >
            {siteName}
          </a>
          <CommandPalette />
          <LanguageSwitcher {hrefFor} extraClass="ml-auto pl-4 sm:hidden" />
        </div>

        <!-- Row 2 on mobile / middle+right on desktop. On phones the links
             sit in one row that scrolls sideways, edge to edge (-mx-4), with
             the right edge faded to say there is more; the active link is
             scrolled into view. From sm up it is the plain desktop row. -->
        <div class="-mx-4 mt-2 flex items-center sm:mx-0 sm:mt-0 sm:flex-1 sm:flex-wrap sm:gap-y-1.5">
          <nav
            use:scrollActiveIntoView={basePath}
            class="flex min-w-0 flex-nowrap items-center gap-x-5 overflow-x-auto whitespace-nowrap py-1 pl-4 pr-10 text-sm font-semibold [mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)] [scrollbar-width:none] sm:ml-4 sm:flex-wrap sm:gap-x-4 sm:gap-y-1.5 sm:overflow-visible sm:p-0 sm:[mask-image:none] lg:ml-8 lg:gap-x-5 [&::-webkit-scrollbar]:hidden"
          >
            <a
              href={localizeHref("/states")}
              class="no-underline {isNavActive('/states', basePath) ? 'text-ink-900 underline underline-offset-4 decoration-2' : 'text-ink-700 hover:text-ink-900'}"
              aria-current={isNavActive('/states', basePath) ? 'page' : undefined}
            >{m.nav_states()}</a>
            <a
              href={localizeHref("/timeline")}
              class="no-underline {isNavActive('/timeline', basePath) ? 'text-ink-900 underline underline-offset-4 decoration-2' : 'text-ink-700 hover:text-ink-900'}"
              aria-current={isNavActive('/timeline', basePath) ? 'page' : undefined}
            >{m.nav_timeline()}</a>
            <a
              href={localizeHref("/interstates")}
              class="no-underline {isNavActive('/interstates', basePath) ? 'text-ink-900 underline underline-offset-4 decoration-2' : 'text-ink-700 hover:text-ink-900'}"
              aria-current={isNavActive('/interstates', basePath) ? 'page' : undefined}
            >{m.nav_interstates()}</a>
            <a
              href={localizeHref("/glossary")}
              class="no-underline {isNavActive('/glossary', basePath) ? 'text-ink-900 underline underline-offset-4 decoration-2' : 'text-ink-700 hover:text-ink-900'}"
              aria-current={isNavActive('/glossary', basePath) ? 'page' : undefined}
            >{m.nav_glossary()}</a>
            <a
              href={localizeHref("/about")}
              class="no-underline {isNavActive('/about', basePath) ? 'text-ink-900 underline underline-offset-4 decoration-2' : 'text-ink-700 hover:text-ink-900'}"
              aria-current={isNavActive('/about', basePath) ? 'page' : undefined}
            >{m.nav_about()}</a>
            <a
              href={localizeHref("/downloads")}
              class="no-underline {isNavActive('/downloads', basePath) ? 'text-ink-900 underline underline-offset-4 decoration-2' : 'text-ink-700 hover:text-ink-900'}"
              aria-current={isNavActive('/downloads', basePath) ? 'page' : undefined}
            >{m.nav_downloads()}</a>
            <a
              href={localizeHref("/connect")}
              class="no-underline {isNavActive('/connect', basePath) ? 'text-ink-900 underline underline-offset-4 decoration-2' : 'text-ink-700 hover:text-ink-900'}"
              aria-current={isNavActive('/connect', basePath) ? 'page' : undefined}
            >{m.nav_connect()}</a>
          </nav>
          <LanguageSwitcher {hrefFor} extraClass="ml-auto hidden border-l border-paper-200 pl-5 sm:flex" />
        </div>

      </div>
    </div>
  </header>
  {/if}

  {#if isEs && !isVideoRoute}
    <p
      class="mx-auto max-w-6xl px-4 py-2 text-xs italic sm:px-6"
      style="color: var(--color-ink-700);"
      role="note"
    >
      {m.source_material_notice()}
      <a href={localizeHref("/about#methodology")} class="underline" style="color: var(--color-ink-900);">{m.nav_methodology_link()}</a>.
    </p>
  {/if}

  <slot />

  {#if !isVideoRoute}
  <footer class="mt-16 border-t px-4 py-8 text-sm" style="background-color: var(--color-paper-100); border-color: var(--color-paper-200); color: var(--color-ink-700);">
    <div class="mx-auto max-w-6xl space-y-3 text-left sm:text-center">
      <p>
        <span class="font-semibold" style="color: var(--color-ink-900);">{siteName}</span>
        {m.footer_tagline_after_name()}
      </p>
      <p>
        <a href={localizeHref("/states")} class="text-ink-700 hover:text-ink-900">{m.nav_states()}</a>
        <span class="mx-1.5 text-ink-500">·</span>
        <a href={localizeHref("/timeline")} class="text-ink-700 hover:text-ink-900">{m.nav_timeline()}</a>
        <span class="mx-1.5 text-ink-500">·</span>
        <a href={localizeHref("/interstates")} class="text-ink-700 hover:text-ink-900">{m.nav_interstates()}</a>
        <span class="mx-1.5 text-ink-500">·</span>
        <a href={localizeHref("/glossary")} class="text-ink-700 hover:text-ink-900">{m.nav_glossary()}</a>
        <span class="mx-1.5 text-ink-500">·</span>
        <a href={localizeHref("/about")} class="text-ink-700 hover:text-ink-900">{m.footer_about()}</a>
        <span class="mx-1.5 text-ink-500">·</span>
        <a href={localizeHref("/downloads")} class="text-ink-700 hover:text-ink-900">{m.nav_downloads()}</a>
        <span class="mx-1.5 text-ink-500">·</span>
        <a href={localizeHref("/connect")} class="text-ink-700 hover:text-ink-900">{m.nav_connect()}</a>
      </p>
      <p class="text-xs" style="color: var(--color-ink-500);">
        {m.footer_credit_prefix()}
        <a href={`https://recoveredfactory.net/${locale}`} target="_blank" rel="noreferrer" class="hover:text-ink-900" style="color: var(--color-ink-700);">{m.footer_credit_org_name()}</a>.
        {m.footer_credit_suffix()}
      </p>
      <p class="text-xs" style="color: var(--color-ink-500);">
        {m.footer_build()} {buildStamp}
      </p>
    </div>
  </footer>
  {/if}
</div>
