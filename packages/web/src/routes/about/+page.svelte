<script lang="ts">
  import { localizeHref } from "$lib/localizeHref";
  import { m } from "$lib/paraglide/messages.js";
  import Gloss from "$lib/components/Gloss.svelte";
  import { SHOW_ELECTIONS } from "$lib/features";
  import { ogImage } from "$lib/ogImage";
  import { getLocale } from "$lib/paraglide/runtime";
  import type { ElectionsCoverage } from "$lib/elections";
  import type { AgencyCounts } from "./+page.server";
  export let data: { electionsCoverage: ElectionsCoverage | null; counts: AgencyCounts };
  const localeTag = getLocale() === "es" ? "es-MX" : "en-US";
  const num = new Intl.NumberFormat(localeTag);
  const dayFmt = new Intl.DateTimeFormat(localeTag, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
  $: coverage = data.electionsCoverage;
  $: title = m.about_meta_title();
  $: description = m.about_meta_description();
  const siteUrl = import.meta.env.PUBLIC_SITE_URL ?? "https://287g.recoveredfactory.net";
  // Page-wide first-mention tracker: gloss the first time each term appears
  // anywhere on the page, not once per paragraph.
  const seen = new Set<string>();
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description} />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />
  <meta property="og:image" content={ogImage('about.png')} />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="twitter:card" content="summary_large_image" />
  <meta property="twitter:image" content={ogImage('about.png')} />
</svelte:head>

<main id="main-content" class="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
  <h1 class="text-2xl font-black text-ink-900 sm:text-4xl">{m.about_heading()}</h1>

  <div class="prose-editorial mt-6 sm:mt-8">
    <p><strong>287(g) Watch</strong> <Gloss text={m.about_intro_1_after_name()} {seen} /></p>

    <p><Gloss text={m.about_intro_2()} {seen} /></p>

    <h2 class="mt-8 font-serif text-xl font-bold text-ink-900 sm:mt-10 sm:text-2xl">{m.about_why_heading()}</h2>

    <p><Gloss text={m.about_why_1()} {seen} /></p>

    <h2 class="mt-8 font-serif text-xl font-bold text-ink-900 sm:mt-10 sm:text-2xl">{m.about_involve_heading()}</h2>

    <p><Gloss text={m.about_involve_lead()} {seen} /></p>

    <ul>
      <li>
        {m.about_involve_corrections_prefix()}
        <a href="https://www.muckrock.com/" target="_blank" rel="noreferrer">MuckRock</a>
      </li>
      <li>
        {m.about_involve_records()}
      </li>
      <li>
        {m.about_involve_methodology_prefix()}
        <a href="#methodology">{m.about_involve_methodology_link()}</a>
        {m.about_involve_methodology_suffix()}
      </li>
    </ul>

    <h2 id="methodology" class="mt-10 scroll-mt-24 font-serif text-2xl font-bold text-ink-900 sm:mt-12 sm:text-3xl">{m.methodology_heading()}</h2>

    <h3 class="mt-6 font-serif text-lg font-bold text-ink-900 sm:mt-8 sm:text-xl">{m.methodology_sources_heading()}</h3>

    <p class="mt-3"><Gloss text={m.methodology_sources_lead()} {seen} /></p>

    <ul>
      <li>
        <strong><a href="https://www.ice.gov/identify-and-arrest/287g" target="_blank" rel="noreferrer">ICE 287(g) participants list</a></strong> <Gloss text={m.methodology_source_ice_body()} {seen} />
      </li>
      <li>
        <strong><a href="https://github.com/appelson/Tracking_287g" target="_blank" rel="noreferrer">appelson/Tracking_287g</a></strong> <Gloss text={m.methodology_source_appelson_body()} {seen} />
      </li>
      <li>
        <strong><a href="https://cde.ucr.cjis.gov/LATEST/webapp/#/pages/downloads" target="_blank" rel="noreferrer">FBI Law Enforcement Employees (LEE)</a></strong>
        <Gloss text={m.methodology_source_lee_body()} {seen} />
      </li>
      <li>
        <strong><a href="https://www.wikidata.org/" target="_blank" rel="noreferrer">Wikidata</a></strong>
        <Gloss text={m.methodology_source_wikidata_body()} {seen} />
      </li>
      <li>
        <strong><a href="https://www.muckrock.com/" target="_blank" rel="noreferrer">MuckRock</a></strong>
        <Gloss text={m.methodology_source_muckrock_body()} {seen} />
      </li>
      <li>
        <strong><a href="https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html" target="_blank" rel="noreferrer">U.S. Census Bureau Gazetteer</a></strong>
        <Gloss text={m.methodology_source_census_body()} {seen} />
      </li>
      <li>
        <strong><a href="https://www.geocod.io/" target="_blank" rel="noreferrer">Geocod.io</a></strong>
        <Gloss text={m.methodology_source_geocodio_body()} {seen} />
      </li>
    </ul>

    <h3 class="mt-6 font-serif text-lg font-bold text-ink-900 sm:mt-8 sm:text-xl">{m.methodology_matching_heading()}</h3>

    <p class="mt-3"><Gloss text={m.methodology_matching_body()} {seen} /></p>

    <h3 class="mt-6 font-serif text-lg font-bold text-ink-900 sm:mt-8 sm:text-xl">{m.methodology_counting_heading()}</h3>

    <p class="mt-3"><Gloss text={m.methodology_counting_body_1({ date: dayFmt.format(new Date(data.counts.asOf)), agencies: num.format(data.counts.agencies), agreements: num.format(data.counts.agreements) })} {seen} /></p>
    <p class="mt-3"><Gloss text={m.methodology_counting_body_2({ count: num.format(data.counts.counted), agencies: num.format(data.counts.agencies) })} {seen} /></p>
    <p class="mt-3"><Gloss text={m.methodology_counting_body_3()} {seen} /></p>

    <h3 class="mt-6 font-serif text-lg font-bold text-ink-900 sm:mt-8 sm:text-xl">{m.methodology_changes_heading()}</h3>
    <p class="mt-3"><Gloss text={m.methodology_changes_body_1()} {seen} /></p>
    <p class="mt-3"><Gloss text={m.methodology_changes_body_2()} {seen} /></p>
    <p class="mt-3"><Gloss text={m.methodology_changes_body_3()} {seen} /></p>

    <h3 class="mt-6 font-serif text-lg font-bold text-ink-900 sm:mt-8 sm:text-xl">{m.methodology_mapping_heading()}</h3>

    <p class="mt-3"><Gloss text={m.methodology_mapping_body()} {seen} /></p>
    <p class="mt-3"><Gloss text={m.methodology_mapping_statewide()} {seen} /></p>

    <h3 class="mt-6 font-serif text-lg font-bold text-ink-900 sm:mt-8 sm:text-xl">{m.methodology_population_heading()}</h3>

    <p class="mt-3"><Gloss text={m.methodology_population_body_1()} {seen} /></p>
    <p class="mt-3"><Gloss text={m.methodology_population_body_2()} {seen} /></p>

    <h3 class="mt-6 font-serif text-lg font-bold text-ink-900 sm:mt-8 sm:text-xl">{m.methodology_limitations_heading()}</h3>

    <ul class="mt-3">
      <li><Gloss text={m.methodology_limitations_li_1()} {seen} /></li>
      <li><Gloss text={m.methodology_limitations_li_2()} {seen} /></li>
    </ul>

    {#if SHOW_ELECTIONS}
      <h3 id="elections" class="mt-6 scroll-mt-24 font-serif text-lg font-bold text-ink-900 sm:mt-8 sm:text-xl">{m.methodology_elections_heading()}</h3>

      <p class="mt-3">{m.methodology_elections_counties()}</p>
      <p class="mt-3">
        {m.methodology_elections_sheriffs()}
        <a href="https://boltsmag.org/whats-on-the-ballot/prosecutor-and-sheriff-elections-in-2026/" target="_blank" rel="noreferrer">{m.methodology_elections_bolts_link()}</a>
      </p>
      {#if coverage?.latest_retrieved}
        <p class="mt-3">
          {m.methodology_elections_coverage({
            date: dayFmt.format(new Date(coverage.latest_retrieved)),
            listed: num.format(coverage.counties_with_list),
            total: num.format(coverage.counties_with_race),
          })}
        </p>
      {/if}
    {/if}

    <h3 id="agreements" class="mt-6 scroll-mt-24 font-serif text-lg font-bold text-ink-900 sm:mt-8 sm:text-xl">{m.methodology_moa_heading()}</h3>

    <h4 class="mt-5 font-serif text-base font-bold text-ink-900 sm:mt-6 sm:text-lg">{m.methodology_moa_coverage_heading()}</h4>
    <p class="mt-3"><Gloss text={m.methodology_moa_coverage_body()} {seen} /></p>

    <h4 class="mt-5 font-serif text-base font-bold text-ink-900 sm:mt-6 sm:text-lg">{m.methodology_moa_signers_heading()}</h4>
    <p class="mt-3"><Gloss text={m.methodology_moa_signers_body()} {seen} /></p>

    <h4 class="mt-5 font-serif text-base font-bold text-ink-900 sm:mt-6 sm:text-lg">{m.methodology_moa_timeline_heading()}</h4>
    <p class="mt-3"><Gloss text={m.methodology_moa_timeline_body_1()} {seen} /></p>
    <p class="mt-3"><Gloss text={m.methodology_moa_timeline_body_2()} {seen} /></p>

    <h4 class="mt-5 font-serif text-base font-bold text-ink-900 sm:mt-6 sm:text-lg">{m.methodology_moa_caveats_heading()}</h4>
    <ul class="mt-3">
      <li><Gloss text={m.methodology_moa_caveats_li_1()} {seen} /></li>
      <li><Gloss text={m.methodology_moa_caveats_li_2()} {seen} /></li>
      <li><Gloss text={m.methodology_moa_caveats_li_3()} {seen} /></li>
      <li><Gloss text={m.methodology_moa_caveats_li_4()} {seen} /></li>
    </ul>

    <h3 id="ai" class="mt-6 scroll-mt-24 font-serif text-lg font-bold text-ink-900 sm:mt-8 sm:text-xl">{m.methodology_ai_heading()}</h3>

    <p class="mt-3"><Gloss text={m.methodology_ai_body_1()} {seen} /></p>
    <p class="mt-3"><Gloss text={m.methodology_ai_body_2()} {seen} /></p>

    <h4 class="mt-5 font-serif text-base font-bold text-ink-900 sm:mt-6 sm:text-lg">{m.methodology_news_gather_heading()}</h4>

    <p class="mt-3"><Gloss text={m.methodology_news_gather_body()} {seen} /></p>

    <p class="mt-3"><Gloss text={m.methodology_news_perplexity_body()} {seen} /></p>
    <!-- Verbatim Perplexity angle prompts: the literal English strings sent to the
         API, so they are intentionally NOT run through i18n (a Spanish reader sees
         the real query, same as the hardcoded URLs/emails below). [STATE] and
         [AFTER to BEFORE] are the per-state / date-window placeholders. -->
    <div class="my-4 space-y-3 border-l-2 border-paper-200 pl-4 text-sm italic text-ink-700">
      <p>"Find news [from AFTER to BEFORE] about the ICE 287(g) program in the state of [STATE]: which local law enforcement agencies signed, expanded, or ended 287(g) agreements, and any reporting or controversy about immigration enforcement cooperation with ICE. Name specific agencies and counties, with sources."</p>
      <p>"[AFTER to BEFORE], what are people saying on social media, Substack, blogs, podcasts, YouTube, and from independent content creators, advocates, and local commentators about the ICE 287(g) program in the state of [STATE]? Include 'discourse' beyond mainstream hard news — activist threads, creator commentary, community reaction. Name specific agencies/counties and link sources where possible."</p>
      <p>"[AFTER to BEFORE], are there any lawsuits, court filings, legal challenges, ACLU/advocacy legal actions, or settlements related to the ICE 287(g) program in the state of [STATE]? Name the agencies/counties involved, the nature of the legal action, and cite sources."</p>
    </div>

    <p class="mt-3"><Gloss text={m.methodology_news_perplexity_note()} {seen} /></p>

    <p class="mt-3"><Gloss text={m.methodology_news_google_body()} {seen} /></p>
    <!-- Verbatim Google News query variants — literal search strings, not translated. -->
    <div class="my-4 flex flex-wrap gap-2 text-sm">
      <code class="rounded bg-paper-100 px-2 py-1 font-mono text-ink-700">"287(g)" [STATE]</code>
      <code class="rounded bg-paper-100 px-2 py-1 font-mono text-ink-700">287g [STATE] ICE</code>
      <code class="rounded bg-paper-100 px-2 py-1 font-mono text-ink-700">[STATE] sheriff immigration enforcement ICE agreement</code>
      <code class="rounded bg-paper-100 px-2 py-1 font-mono text-ink-700">[STATE] police 287g immigration</code>
      <code class="rounded bg-paper-100 px-2 py-1 font-mono text-ink-700">ICE 287(g) [STATE] county jail</code>
      <code class="rounded bg-paper-100 px-2 py-1 font-mono text-ink-700">[STATE] immigration enforcement local law enforcement ICE</code>
    </div>

    <p class="mt-3"><Gloss text={m.methodology_news_google_note()} {seen} /></p>

    <h4 class="mt-5 font-serif text-base font-bold text-ink-900 sm:mt-6 sm:text-lg">{m.methodology_news_relevance_heading()}</h4>

    <p class="mt-3"><Gloss text={m.methodology_news_relevance_body()} {seen} /></p>

    <h4 class="mt-5 font-serif text-base font-bold text-ink-900 sm:mt-6 sm:text-lg">{m.methodology_news_grounding_heading()}</h4>

    <p class="mt-3"><Gloss text={m.methodology_news_grounding_body()} {seen} /></p>
    <p class="mt-3"><Gloss text={m.methodology_news_legislation_body()} {seen} /></p>
    <p class="mt-3"><Gloss text={m.methodology_news_output_body()} {seen} /></p>

    <h3 class="mt-6 font-serif text-lg font-bold text-ink-900 sm:mt-8 sm:text-xl">{m.methodology_updates_heading()}</h3>

    <p class="mt-3"><Gloss text={m.methodology_updates_body()} {seen} /></p>

    <h3 class="mt-6 font-serif text-lg font-bold text-ink-900 sm:mt-8 sm:text-xl">{m.methodology_license_heading()}</h3>

    <p class="mt-3"><Gloss text={m.methodology_license_body()} {seen} /></p>

    <h2 class="mt-8 font-serif text-xl font-bold text-ink-900 sm:mt-10 sm:text-2xl">{m.contact_heading()}</h2>

    <p class="mt-3">{m.contact_body()}</p>
    <ul class="mt-3">
      <li>Tory Lysik — <a href="mailto:lysiktory@gmail.com">lysiktory@gmail.com</a> · <a href="https://tlysik.com" target="_blank" rel="noreferrer">tlysik.com</a></li>
      <li>David Eads — <a href="mailto:davideads@recoveredfactory.net">davideads@recoveredfactory.net</a> · <a href="https://davideads.com" target="_blank" rel="noreferrer">davideads.com</a></li>
      <li>Recovered Factory — <a href="https://recoveredfactory.net/en" target="_blank" rel="noreferrer">recoveredfactory.net</a></li>
    </ul>
  </div>
</main>
