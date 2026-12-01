<script lang="ts">
  import type { PageData } from "./$types";
  import type { Agreement, HistoryEvent } from "$lib/homeData.types";
  import { MODEL_COLORS, MODEL_SHORT, MODEL_SLUG, modelChipStyle } from "$lib/colors";
  import { STATE_NAMES } from "$lib/states";
  import { getLocale } from "$lib/paraglide/runtime";
  import { localizeHref } from "$lib/localizeHref";
  import { m } from "$lib/paraglide/messages.js";
  import { ogImage } from "$lib/ogImage";
  import AgencyElections from "$lib/components/AgencyElections.svelte";
  import AgencyMap from "$lib/components/AgencyMap.svelte";
  import Gloss from "$lib/components/Gloss.svelte";
  import { SHOW_SUCCESS_STORIES } from "$lib/features";
  import MonthlyBars from "$lib/components/MonthlyBars.svelte";
  import { completeMonths, spanWindow, type DataSpan } from "$lib/ddpStats";

  export let data: PageData;
  const seen = new Set<string>();

  // Reactive destructure so navigating between agencies (e.g. via the header
  // search — same dynamic route, same component instance) actually refreshes
  // content.
  $: ({ agency, relatedAgencies, muckrock, elections, successStories, detainerStats, detainerSpan } = data);

  const MUCKROCK_SIGNUP_URL = "https://accounts.muckrock.com/accounts/signup/";

  // Only JEM/TFM/WSO have a short display form (MODEL_SHORT) — the story
  // PDFs also use officer-title phrases ("Designated Immigration Officer",
  // "Deportation Officer") that aren't 287(g) program models at all, so
  // those fall back to their own raw text rather than being forced into
  // MODEL_SHORT's three-entry map.
  const storyModelLabel = (modelType: string | null): string | null =>
    modelType ? (MODEL_SHORT[modelType] ?? modelType) : null;

  const statusLabel = (status: string): string => {
    switch (status) {
      case "done": return m.agency_records_status_done();
      case "ack": return m.agency_records_status_ack();
      case "lawsuit": return m.agency_records_status_lawsuit();
      case "processed": return m.agency_records_status_processed();
      default: return m.agency_records_status_unknown();
    }
  };

  const siteUrl = import.meta.env.PUBLIC_SITE_URL ?? "https://287g.recoveredfactory.net";
  $: title = m.agency_meta_title({ agency_name: agency.name });
  $: description = [
    m.agency_meta_description_base({ agency_name: agency.name, state: agency.state }),
    agency.primary_model ? m.agency_meta_description_model({ model: agency.primary_model }) : "",
    agency.population ? m.agency_meta_description_pop({ pop: intFmt.format(agency.population) }) : "",
  ].filter(Boolean).join(" ");
  $: canonicalUrl = siteUrl + localizeHref(`/agency/${agency.slug}`);

  $: jsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "GovernmentOrganization",
        name: agency.name,
        url: canonicalUrl,
        address: {
          "@type": "PostalAddress",
          addressLocality: agency.city,
          addressRegion: agency.state,
          addressCountry: "US",
        },
        ...(agency.lee?.total_pe_ct
          ? { numberOfEmployees: { "@type": "QuantitativeValue", value: agency.lee.total_pe_ct } }
          : {}),
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: m.agency_breadcrumb_home(), item: siteUrl + localizeHref("/") },
          ...(agency.state
            ? [{
                "@type": "ListItem", position: 2,
                name: STATE_NAMES[agency.state] ?? agency.state,
                item: siteUrl + localizeHref(`/state/${agency.state.toLowerCase()}`),
              }]
            : []),
          { "@type": "ListItem", position: agency.state ? 3 : 2, name: agency.name, item: canonicalUrl },
        ],
      },
    ],
  });

  const localeTag = getLocale() === "es" ? "es-MX" : "en-US";
  const intFmt = new Intl.NumberFormat(localeTag);
  const monthYearFmt = new Intl.DateTimeFormat(localeTag, { year: "numeric", month: "long", timeZone: "UTC" });
  const ddpDateFmt = new Intl.DateTimeFormat(localeTag, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
  const fullMonthsWindow = (span: DataSpan) => {
    const months = completeMonths(span);
    const label = (ym: string) => monthYearFmt.format(new Date(`${ym}-01T00:00:00Z`));
    return { from: label(months[0]), to: label(months[months.length - 1]) };
  };

  // MOA dates (date_signed, date_filename) are free text exactly as written in
  // the document — "9/22/2025", "1/26/26", "March 17, 2025" — or a MMDDYY
  // filename stub like "042925". Normalize to ISO YYYY-MM-DD so Date parsing is
  // timezone-stable: a non-ISO string is parsed as *local* time, which shifts
  // the calendar day by one for viewers east of UTC and desyncs the SSR (UTC)
  // and client renders. Returns the input unchanged when we can't parse it.
  const MONTHS: Record<string, number> = {
    january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
    july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  };
  const toIsoDate = (d?: string | null): string | null => {
    if (!d) return null;
    const s = d.trim();
    const pad = (n: string | number) => String(n).padStart(2, "0");
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s; // already ISO
    let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/); // M/D/YYYY or M/D/YY
    if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${pad(m[1])}-${pad(m[2])}`;
    m = s.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4}|\d{2})$/); // "Month D, YYYY"
    const mo = m ? MONTHS[m[1].toLowerCase()] : undefined;
    if (m && mo) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${pad(mo)}-${pad(m[2])}`;
    m = s.match(/^(\d{2})(\d{2})(\d{2})$/); // MMDDYY filename stub → 20YY-MM-DD
    if (m) return `20${m[3]}-${m[1]}-${m[2]}`;
    return s;
  };
  const dateFmt = (d?: string | null) => {
    const iso = toIsoDate(d);
    if (!iso) return null;
    try {
      return new Intl.DateTimeFormat(localeTag, {
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      }).format(new Date(iso));
    } catch {
      return d ?? null;
    }
  };

  // Show "First seen in ICE data" only when it actually diverges from the
  // signing date. Since signed_date is now ICE's earliest reported date (#118),
  // the two land within days for most agencies — the tile only earns its space
  // for the cases where they genuinely differ (e.g. long-standing agreements
  // first tracked in 2025). Threshold: more than two weeks apart (empirically
  // chosen). Shared by the key-facts tile and the history "first seen" note so
  // the two can't drift apart.
  const DAY_MS = 86_400_000;
  const FIRST_SEEN_LAG_MS = 14 * DAY_MS;
  $: showFirstSeen =
    !!agency.first_seen_date &&
    (!agency.signed_date ||
      Math.abs(+new Date(agency.first_seen_date) - +new Date(agency.signed_date)) > FIRST_SEEN_LAG_MS);

  // Per-agreement display (#3). An agency can hold several agreements (JEM/TFM/WSO)
  // whose ICE signer / date / public-affairs POC sometimes diverge. We show the
  // grouped "Agreements on file" section when there's more than one agreement, or
  // when the roster lists a model we have no PDF for (partial coverage) — that's
  // when the single-tile view would either hide a divergent POC or imply the
  // archive is complete. A lone, fully-covered agreement still renders "as today".
  $: coverage = agency.agreement_coverage;
  $: isPartial = !!coverage && coverage.onFile < coverage.modelsListed;
  $: showAgreements =
    !!agency.agreements && agency.agreements.length > 0 &&
    (agency.agreements.length > 1 || isPartial);

  // The single-agreement view now renders the same card as the multi view. Prefer
  // the real per-agreement record when we have one; otherwise synthesize an
  // Agreement from the flat primary fields so older/PDF-less agencies still show a
  // card. Null when there's nothing agreement-specific worth carding.
  $: singleAgreement = deriveSingleAgreement(agency);
  function deriveSingleAgreement(a: typeof agency): Agreement | null {
    if (a.agreements && a.agreements.length >= 1) return a.agreements[0];
    const hasContent =
      a.ice_signer_name || a.lea_signer_name || a.ice_field_office ||
      a.moa_poc_name || a.moa_poc_address || a.moa_poc_phone || a.moa_poc_email || a.moa_url;
    if (!hasContent) return null;
    return {
      model: a.primary_model ?? null,
      pdf_url: a.moa_url ?? null,
      date_signed: a.signed_date ?? null,
      date_filename: null,
      ice_signer_name: a.ice_signer_name ?? null,
      ice_signer_title: a.ice_signer_title ?? null,
      ice_field_office: a.ice_field_office ?? null,
      lea_signer_name: a.lea_signer_name ?? null,
      moa_poc_name: a.moa_poc_name ?? null,
      moa_poc_email: a.moa_poc_email ?? null,
      moa_poc_phone: a.moa_poc_phone ?? null,
      moa_poc_address: a.moa_poc_address ?? null,
      addendum_date: null,
      addendum_signer: null,
    };
  }

  // Agreement history, re-keyed on signing dates. ICE's roster snapshots tell us
  // when a model was first *detected* (event.date); the signed MOAs tell us when
  // it was actually *signed*. We show the signing date as the primary date on the
  // timeline. When a model's PDF has no readable date, the agency's first models
  // fall back to ICE's own signing date for the agency (`signed_date`, its earliest
  // report, #118) and later additions to the detection date. #356
  //
  // The "first seen in ICE data" note is only worth showing when detection lagged
  // signing past FIRST_SEEN_LAG_MS: ICE publishes 2–3 roster updates a week, so a
  // few days' gap is normal publishing lag, not signal. A longer gap is a real
  // oddity (same threshold as the key-facts tile above).
  type HistoryRow = {
    date: string;          // effective date shown (signed if known, else detected)
    detectionDate: string; // when the model first appeared in ICE's roster
    flagFirstSeen: boolean; // show the "first seen" note (detection lagged > 2 weeks)
    added: string[];
    removed: string[];
  };
  $: signedDatesByModel = buildSignedMap(agency.agreements ?? []);
  function buildSignedMap(ags: Agreement[]): Map<string, string[]> {
    const map = new Map<string, string[]>();
    for (const a of ags) {
      const d = toIsoDate(a.date_signed ?? a.date_filename);
      if (!a.model || !d) continue;
      const list = map.get(a.model);
      if (list) list.push(d);
      else map.set(a.model, [d]);
    }
    for (const list of map.values()) list.sort((x, y) => +new Date(x) - +new Date(y));
    return map;
  }
  // A model can be signed, dropped, and re-signed (e.g. a TFM signed twice). Match
  // an addition detected at `detected` to the most recent *unconsumed* signing on
  // or before it — a model can't enter the roster before it's signed — then
  // consume it so a later re-add can't reuse the same signing. A model signed once
  // but dropped and re-added therefore dates its re-add by detection (there's no
  // second signing to claim) instead of duplicating the first signing's row. Falls
  // back to the earliest remaining signing, else null (→ date by detection).
  function takeSignedDate(dates: string[] | undefined, detected: string): string | null {
    if (!dates || dates.length === 0) return null;
    const dt = +new Date(detected);
    let idx = -1;
    for (let i = 0; i < dates.length; i++) if (+new Date(dates[i]) <= dt) idx = i; // last ≤ dt wins
    if (idx === -1) idx = 0; // none on/before detection → earliest remaining
    return dates.splice(idx, 1)[0];
  }
  $: historyRows = buildHistoryRows(agency.history ?? [], signedDatesByModel, agency.signed_date ?? null);
  function buildHistoryRows(history: HistoryEvent[], signed: Map<string, string[]>, agencySigned: string | null): HistoryRow[] {
    const rows: HistoryRow[] = [];
    // Copy each model's signings so takeSignedDate can consume them without
    // mutating the shared map, and walk events oldest→newest so earlier adds
    // claim earlier signings.
    const remaining = new Map<string, string[]>();
    for (const [model, list] of signed) remaining.set(model, [...list]);
    const events = [...history].sort((a, b) => +new Date(a.date) - +new Date(b.date));
    // signed_date is the agency's earliest signing, so it can only stand in for
    // the models that entered the roster first.
    let firstAdd = true;
    for (const ev of events) {
      // Group this event's added models by their effective (signing) date, so a
      // same-snapshot batch signed on different days splits into separate rows.
      const groups = new Map<string, HistoryRow>();
      for (const model of ev.added) {
        const s = takeSignedDate(remaining.get(model), ev.date) ?? (firstAdd ? agencySigned : null);
        const date = s ?? ev.date;
        const key = `${date}|${s ? "s" : "d"}`;
        let g = groups.get(key);
        if (!g) {
          const lag = +new Date(ev.date) - +new Date(date);
          g = { date, detectionDate: ev.date, flagFirstSeen: !!s && lag > FIRST_SEEN_LAG_MS, added: [], removed: [] };
          groups.set(key, g);
        }
        g.added.push(model);
      }
      rows.push(...groups.values());
      if (ev.added.length > 0) firstAdd = false;
      if (ev.removed.length > 0) {
        rows.push({ date: ev.date, detectionDate: ev.date, flagFirstSeen: false, added: [], removed: ev.removed });
      }
    }
    rows.sort((a, b) => +new Date(a.date) - +new Date(b.date));
    return rows;
  }
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description} />
  <meta property="og:type" content="article" />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />
  <meta property="og:url" content={canonicalUrl} />
  <meta property="og:image" content={ogImage(`agency/${agency.slug}.png`)} />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="twitter:card" content="summary_large_image" />
  <meta property="twitter:title" content={title} />
  <meta property="twitter:description" content={description} />
  <meta property="twitter:image" content={ogImage(`agency/${agency.slug}.png`)} />
  {@html `<script type="application/ld+json">${jsonLd}</script>`}
</svelte:head>

<main id="main-content" class="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12">
  <!-- Breadcrumb -->
  <nav class="text-sm text-ink-700" aria-label={m.breadcrumb_aria()}>
    <a href={localizeHref("/")} class="no-underline hover:underline">{m.agency_breadcrumb_home()}</a>
    {#if agency.state}
      <span class="mx-1.5">›</span>
      <a href={localizeHref(`/state/${agency.state.toLowerCase()}`)} class="no-underline hover:underline">{STATE_NAMES[agency.state] ?? agency.state}</a>
    {/if}
    <span class="mx-1.5">›</span>
    <span>{agency.name}</span>
  </nav>

  <!-- Header -->
  <div class="mt-6">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 class="text-2xl font-black leading-tight text-ink-900 sm:text-3xl">
          {agency.name}
        </h1>
        <p class="mt-1 text-base text-ink-700">
          {[agency.agency_type, agency.city, agency.county].filter(Boolean).join(" · ")}{#if agency.state}{#if agency.agency_type || agency.city || agency.county}{" · "}{/if}<a
              href={localizeHref(`/state/${agency.state.toLowerCase()}`)}
              class="text-ink-700 no-underline hover:underline"
            >{agency.state}</a>
          {/if}
        </p>
        <p class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          {#if data.officerCtRank > 0}
            <span class="font-mono text-ink-500">{m.agency_rank_of({ rank: data.officerCtRank, total: data.officerCtRankTotal })}</span>
          {/if}
        </p>
      </div>
      <div class="flex flex-wrap gap-1.5">
        {#each agency.models as model}
          <a
            href={localizeHref(`/model/${MODEL_SLUG[model] ?? ''}`)}
            class="rounded px-2.5 py-1 text-sm font-semibold no-underline hover:opacity-85"
            style={modelChipStyle(model)}
          >
            {MODEL_SHORT[model] ?? model}
          </a>
        {:else}
          <span
            class="rounded border border-ink-500 px-2.5 py-1 text-sm text-ink-700"
            title={m.agency_model_unknown_title()}
          >
            {m.agency_model_unknown()}
          </span>
        {/each}
      </div>
    </div>
  </div>

  <!-- Editorial notes -->
  {#if agency.notes && agency.notes.length > 0}
    <aside class="mt-6 rounded-lg border-l-4 border-[#BE6079] p-4 text-sm" style="background: var(--color-paper-100); color: var(--color-ink-900);">
      <ul class="space-y-2">
        {#each agency.notes as note}
          <li>
            {note.text}
            {#if note.related_slug}
              {@const related = relatedAgencies[note.related_slug]}
              {#if related}
                <a
                  href={localizeHref(`/agency/${related.slug}`)}
                  class="ml-1 font-semibold no-underline hover:underline"
                >{m.agency_note_view_related({ name: related.name })}</a>
              {/if}
            {/if}
          </li>
        {/each}
      </ul>
    </aside>
  {/if}

  <!-- Location map -->
  <div class="mt-6">
    <div
      class="relative h-[45vh] min-h-[280px] max-h-[420px] overflow-hidden rounded-lg border shadow-sm"
      style="border-color: var(--color-paper-200);"
      role="region"
      aria-label={agency.lat != null ? m.agency_map_aria({ agency: agency.name }) : m.state_map_aria({ state: STATE_NAMES[agency.state] ?? agency.state })}
    >
      {#key agency.slug}
        <AgencyMap
          lat={agency.lat}
          lng={agency.lng}
          state={agency.state}
          primaryModel={agency.primary_model}
          currentSlug={agency.slug}
          name={agency.name}
        />
      {/key}
    </div>
  </div>

  <!-- Ended notice (terminated agencies) -->
  {#if agency.terminated_date}
    <div class="mt-6 rounded-lg border-l-4 border-[#BE6079] px-4 py-3" style="background: var(--color-paper-100);">
      <p class="text-sm font-bold uppercase tracking-wide" style="color: var(--color-ink-900);">{m.agency_ended_heading()}</p>
      <p class="mt-1 text-sm" style="color: var(--color-ink-700);">
        {m.agency_ended_body({ agency_name: agency.name, date: dateFmt(agency.terminated_date) ?? "" })}
      </p>
    </div>
  {/if}

  <!-- One agreement, rendered identically for the single- and multi-agreement
       views. Three labeled blocks — the agency signatory, the ICE signatory (+
       field office), and the public-affairs contact — each collapsing when its
       data is missing. -->
  {#snippet agreementCard(ag: Agreement)}
    {@const agDate = dateFmt(ag.date_signed ?? ag.date_filename)}
    <article>
      <!-- Model + signed date, with a link straight to the agreement PDF. -->
      <p class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span
          class="inline-block rounded px-2 py-0.5 text-sm font-bold"
          style={modelChipStyle(ag.model)}
        >{MODEL_SHORT[ag.model ?? ''] ?? ag.model ?? m.agency_agreements_other_model()}</span>
        {#if agDate}<span class="text-sm text-ink-500">{m.agency_agreements_signed({ date: agDate })}</span>{/if}
        {#if ag.pdf_url}
          <a href={ag.pdf_url} target="_blank" rel="noreferrer" class="text-sm font-semibold no-underline hover:underline">{m.agency_moa_view_pdf()}</a>
        {/if}
      </p>
      {#if ag.lea_signer_name || ag.ice_signer_name || ag.ice_field_office || ag.moa_poc_name || ag.moa_poc_address || ag.moa_poc_phone || ag.moa_poc_email}
        <ul class="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-700">
          {#if ag.lea_signer_name}
            <li><span class="text-ink-500">{m.agency_signed_by_party({ party: agency.name })}:</span> <span class="font-medium text-ink-900">{ag.lea_signer_name}</span></li>
          {/if}
          {#if ag.ice_signer_name || ag.ice_field_office}
            <li>
              <span class="text-ink-500">{m.agency_signed_by_party({ party: "ICE" })}:</span>
              {#if ag.ice_signer_name}<span class="font-medium text-ink-900">{ag.ice_signer_name}</span>{ag.ice_signer_title ? `, ${ag.ice_signer_title}` : ""}{/if}{#if ag.ice_field_office}{ag.ice_signer_name ? "; " : ""}{m.agency_field_office()}: {ag.ice_field_office}{/if}
            </li>
          {/if}
          {#if ag.moa_poc_name || ag.moa_poc_address || ag.moa_poc_phone || ag.moa_poc_email}
            <li>
              <span class="text-ink-500">{m.agency_agreements_pa_contact()}:</span>
              {#if ag.moa_poc_name}<span class="font-medium text-ink-900">{ag.moa_poc_name}</span>{/if}{#if ag.moa_poc_address}{ag.moa_poc_name ? ", " : ""}{ag.moa_poc_address}{/if}{#if ag.moa_poc_phone}{ag.moa_poc_name || ag.moa_poc_address ? " · " : ""}<a href="tel:{ag.moa_poc_phone}" class="text-ink-700 hover:underline">{ag.moa_poc_phone}</a>{/if}{#if ag.moa_poc_email}{ag.moa_poc_name || ag.moa_poc_address || ag.moa_poc_phone ? " · " : ""}<a href="mailto:{ag.moa_poc_email}" class="break-words text-ink-700 hover:underline">{ag.moa_poc_email}</a>{/if}
            </li>
          {/if}
        </ul>
      {/if}
    </article>
  {/snippet}

  <!-- Key facts -->
  <dl class="mt-8 grid gap-6 border-y border-paper-200 py-8 sm:grid-cols-3">
    {#if agency.signed_date}
      <div>
        <dt class="stat-label">{m.agency_signed_date()}</dt>
        <dd class="mt-1 text-xl font-bold text-ink-900">{dateFmt(agency.signed_date)}</dd>
      </div>
    {/if}
    {#if showFirstSeen}
      <div>
        <dt class="stat-label">{m.agency_first_seen()}</dt>
        <dd class="mt-1 text-xl font-bold text-ink-900">{dateFmt(agency.first_seen_date)}</dd>
      </div>
    {/if}
    <!-- ICE field office / signer / public-affairs contact now live in the
         agreement card below (single- and multi-agreement views alike). -->
    {#if agency.lee?.population != null}
      <div>
        <dt class="stat-label">{m.agency_population()}</dt>
        <dd class="mt-1 text-xl font-bold text-ink-900">
          {intFmt.format(agency.lee.population)}<a href="https://cde.ucr.cjis.gov/LATEST/webapp/#/pages/downloads" target="_blank" rel="noreferrer" title="FBI Law Enforcement Employees data, {agency.lee.data_year}" class="ml-1.5 text-xs font-normal text-ink-500 no-underline hover:text-ink-700 hover:underline">FBI {agency.lee.data_year}</a>
        </dd>
      </div>
    {:else if agency.population != null}
      <div>
        <dt class="stat-label">{m.agency_population()}</dt>
        <dd class="mt-1 text-xl font-bold text-ink-900">{intFmt.format(agency.population)}</dd>
      </div>
    {/if}
    {#if agency.lee?.officer_ct != null}
      <div>
        <dt class="stat-label">{m.agency_officers()}</dt>
        <dd class="mt-1 text-xl font-bold text-ink-900">
          {intFmt.format(agency.lee.officer_ct)}<a href="https://cde.ucr.cjis.gov/LATEST/webapp/#/pages/downloads" target="_blank" rel="noreferrer" title="FBI Law Enforcement Employees data, {agency.lee.data_year}" class="ml-1.5 text-xs font-normal text-ink-500 no-underline hover:text-ink-700 hover:underline">FBI {agency.lee.data_year}</a>
        </dd>
      </div>
    {/if}
    {#if agency.lee?.civilian_ct != null}
      <div>
        <dt class="stat-label">{m.agency_civilian_staff()}</dt>
        <dd class="mt-1 text-xl font-bold text-ink-900">
          {intFmt.format(agency.lee.civilian_ct)}<a href="https://cde.ucr.cjis.gov/LATEST/webapp/#/pages/downloads" target="_blank" rel="noreferrer" title="FBI Law Enforcement Employees data, {agency.lee.data_year}" class="ml-1.5 text-xs font-normal text-ink-500 no-underline hover:text-ink-700 hover:underline">FBI {agency.lee.data_year}</a>
        </dd>
      </div>
    {/if}
    {#if agency.lee?.total_pe_ct != null}
      <div>
        <dt class="stat-label">{m.agency_total_personnel()}</dt>
        <dd class="mt-1 text-xl font-bold text-ink-900">
          {intFmt.format(agency.lee.total_pe_ct)}<a href="https://cde.ucr.cjis.gov/LATEST/webapp/#/pages/downloads" target="_blank" rel="noreferrer" title="FBI Law Enforcement Employees data, {agency.lee.data_year}" class="ml-1.5 text-xs font-normal text-ink-500 no-underline hover:text-ink-700 hover:underline">FBI {agency.lee.data_year}</a>
        </dd>
      </div>
    {/if}
    {#if agency.agreement?.population_policed != null}
      <div>
        <dt class="stat-label">{m.agency_population_policed()}</dt>
        <dd class="mt-1 text-xl font-bold text-ink-900">{intFmt.format(agency.agreement.population_policed)}</dd>
        <dd class="mt-0.5 text-xs text-ink-500">{m.agency_source_moa()}</dd>
      </div>
    {/if}
    {#if agency.agreement?.operating_budget != null}
      <div>
        <dt class="stat-label">{m.agency_operating_budget()}</dt>
        <dd class="mt-1 text-xl font-bold text-ink-900">${intFmt.format(agency.agreement.operating_budget)}</dd>
        <dd class="mt-0.5 text-xs text-ink-500">{m.agency_source_moa()}</dd>
      </div>
    {/if}
    {#if agency.moa_url}
      <div>
        <dt class="stat-label">{m.agency_moa_heading()}</dt>
        <dd class="mt-1">
          <a
            href={agency.moa_url}
            target="_blank"
            rel="noreferrer"
            class="text-sm font-semibold no-underline hover:underline"
          >{m.agency_moa_view_pdf()}</a>
        </dd>
      </div>
    {/if}
  </dl>

  <!-- Elections, up here until the November 3 election; dark behind SHOW_ELECTIONS (the loader sends nothing while it is off). -->
  {#if elections}
    {#key agency.slug}
      <AgencyElections
        {elections}
        agencyName={agency.name}
        agencySlug={agency.slug}
        state={agency.state}
        stateName={STATE_NAMES[agency.state] ?? agency.state}
        county={agency.county ?? null}
        municipal={agency.agency_type === "Municipality"}
        pageUrl={canonicalUrl}
      />
    {/key}
  {/if}

  {#if detainerStats}
    {@const span = spanWindow(detainerSpan, ddpDateFmt)}
    {@const topCountries = Object.entries(detainerStats.by_country).sort((a, b) => b[1] - a[1]).slice(0, 8)}
    <section class="mt-10">
      <h2 class="font-serif text-xl font-bold text-ink-900">{m.agency_detainers_heading()}</h2>
      <p class="mt-2 text-ink-700">
        <Gloss text={m.agency_detainers_intro()} {seen} />
      </p>
      <p class="mt-1 text-sm text-ink-500">
        {m.agency_detainers_source_dek()}
        <a
          href="https://deportationdata.org"
          target="_blank"
          rel="noreferrer"
          title={m.agency_detainers_source_title()}
          class="font-semibold no-underline hover:underline"
        >{m.agency_detainers_source_short()}</a>.
      </p>

      <p class="mt-5 font-serif text-3xl font-bold text-ink-900">
        {intFmt.format(detainerStats.total)}
        <span class="text-base font-normal text-ink-500">{detainerStats.total === 1 ? m.agency_detainers_total_label_one() : m.agency_detainers_total_label_other()}</span>
      </p>
      <p class="text-xs text-ink-500">{m.agency_detainers_since(span)} {m.ddp_counting_rule()}</p>

      <div class="mt-5">
        <p class="text-xs font-semibold uppercase tracking-wider text-ink-500">{m.ddp_by_month_heading()}</p>
        <div class="mt-2">
          <MonthlyBars byMonth={detainerStats.by_month} color={MODEL_COLORS["Task Force Model"]} label={m.agency_detainers_month_aria({ agency: agency.name })} span={detainerSpan} />
        </div>
        <p class="mt-1 text-xs text-ink-500">{m.ddp_complete_months_note(fullMonthsWindow(detainerSpan))}</p>
      </div>

      <!-- Outcome breakdown -->
      <div class="mt-5 flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
        {#if detainerStats.by_outcome.booked}
          <span class="text-ink-700"><span class="font-semibold text-ink-900">{intFmt.format(detainerStats.by_outcome.booked)}</span> {m.agency_detainers_outcome_booked()}</span>
        {/if}
        {#if detainerStats.by_outcome.released}
          <span class="text-ink-700"><span class="font-semibold text-ink-900">{intFmt.format(detainerStats.by_outcome.released)}</span> {m.agency_detainers_outcome_released()}</span>
        {/if}
        {#if detainerStats.by_outcome.declined_by_agency}
          <span class="text-ink-700"><span class="font-semibold text-ink-900">{intFmt.format(detainerStats.by_outcome.declined_by_agency)}</span> {m.agency_detainers_outcome_declined()}</span>
        {/if}
        {#if detainerStats.by_outcome.pending}
          <span class="text-ink-500"><span class="font-semibold">{intFmt.format(detainerStats.by_outcome.pending)}</span> {m.agency_detainers_outcome_pending()}</span>
        {/if}
      </div>

      <!-- Top countries of origin -->
      {#if topCountries.length > 0}
        <div class="mt-5">
          <p class="text-xs font-semibold uppercase tracking-wider text-ink-500">{m.agency_detainers_countries_heading()}</p>
          <div class="mt-2 flex flex-wrap gap-1.5">
            {#each topCountries as [country, count]}
              <span class="rounded bg-paper-100 px-2.5 py-1 text-xs font-medium text-ink-700">
                {country} <span class="text-ink-500">{intFmt.format(count)}</span>
              </span>
            {/each}
          </div>
        </div>
      {/if}

      <p class="mt-4 text-xs italic leading-relaxed text-ink-500">{m.agency_detainers_disclaimer()}</p>
    </section>
  {/if}

  <!-- Agreement intro (multi-agreement view only: it sits above the per-model
       cards. The single-agreement view renders its own heading + card below). -->
  {#if showAgreements && agency.moa_url}
    <section class="mt-10">
      <h2 class="font-serif text-xl font-bold text-ink-900">{m.agency_moa_heading()}</h2>
      <p class="mt-2 text-ink-700">
        <Gloss text={m.agency_moa_body({ agency_name: agency.name })} {seen} />
      </p>
      <a
        href={agency.moa_url}
        target="_blank"
        rel="noreferrer"
        class="mt-3 inline-block rounded border border-paper-200 px-4 py-2 text-sm font-medium text-ink-700 no-underline hover:bg-paper-100"
      >
        {m.agency_moa_view_pdf()}
      </a>
    </section>
  {/if}

  <!-- Single-agreement view: the same card the multi-agreement view uses, under
       the MOA heading. The signatory / ICE / public-affairs contact that used to
       be scattered across key-facts tiles + a separate section now live here. -->
  {#if !showAgreements && singleAgreement}
    <section class="mt-10">
      <h2 class="font-serif text-xl font-bold text-ink-900">{m.agency_moa_heading()}</h2>
      {#if agency.moa_url}
        <p class="mt-2 text-ink-700">
          <Gloss text={m.agency_moa_body({ agency_name: agency.name })} {seen} />
        </p>
      {/if}
      <div class="mt-4">
        {@render agreementCard(singleAgreement)}
      </div>
      <p class="mt-3 text-xs italic text-ink-500">{m.agency_pa_contact_note()}</p>
    </section>
  {/if}

  <!-- Agreements on file (#3): one block per model-agreement (JEM/TFM/WSO). Their
       ICE signer / date / public-affairs POC sometimes diverge, so each is shown
       and attributed separately. Framed as "on file" — the archive is incomplete. -->
  {#if showAgreements && agency.agreements}
    <section class="mt-10">
      <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 class="font-serif text-xl font-bold text-ink-900">{m.agency_agreements_heading()}</h2>
        {#if coverage && coverage.modelsListed > 1}
          <p class="text-xs font-semibold uppercase tracking-wider" style="color: {isPartial ? '#BE6079' : 'var(--color-ink-500)'};">
            {m.agency_agreements_coverage({ onFile: coverage.onFile, total: coverage.modelsListed })}
          </p>
        {/if}
      </div>
      <p class="mt-1 text-sm text-ink-500">{m.agency_agreements_caption()}</p>

      <div class="mt-4 space-y-5">
        {#each agency.agreements as ag}
          {@render agreementCard(ag)}
        {/each}
      </div>
      <p class="mt-3 text-xs italic text-ink-500">{m.agency_pa_contact_note()}</p>
    </section>
  {/if}

  <!-- Contact (the agency's own public contact info, sourced separately) -->
  <section class="mt-10">
    <h2 class="font-serif text-xl font-bold text-ink-900">{m.agency_contact_heading()}</h2>
    {#if agency.contact_address || agency.contact_phone || agency.contact_email || agency.contact_website}
      <dl class="mt-4 space-y-3">
        {#if agency.contact_address}
          <div class="flex gap-4">
            <dt class="w-20 shrink-0 pt-0.5 stat-label">{m.agency_contact_address()}</dt>
            <dd class="text-ink-700">{agency.contact_address}</dd>
          </div>
        {/if}
        {#if agency.contact_phone}
          <div class="flex gap-4">
            <dt class="w-20 shrink-0 pt-0.5 stat-label">{m.agency_contact_phone()}</dt>
            <dd><a href="tel:{agency.contact_phone}">{agency.contact_phone}</a></dd>
          </div>
        {/if}
        {#if agency.contact_email}
          <div class="flex gap-4">
            <dt class="w-20 shrink-0 pt-0.5 stat-label">{m.agency_contact_email()}</dt>
            <dd><a href="mailto:{agency.contact_email}">{agency.contact_email}</a></dd>
          </div>
        {/if}
        {#if agency.contact_website}
          <div class="flex gap-4">
            <dt class="w-20 shrink-0 pt-0.5 stat-label">{m.agency_contact_website()}</dt>
            <dd class="min-w-0 break-all"><a href={agency.contact_website} target="_blank" rel="noreferrer">{agency.contact_website}</a></dd>
          </div>
        {/if}
      </dl>
    {:else}
      <p class="mt-3 text-sm italic text-ink-700">{m.agency_contact_none()}</p>
    {/if}
  </section>

  <!-- Agreement history (restored in #118 Phase B-min, now on rename-resolved data).
       Re-keyed on signing dates; the detection date rides along as a "first seen" note. -->
  {#if historyRows.length > 0}
    <section class="mt-10">
      <h2 class="font-serif text-xl font-bold text-ink-900">{m.agency_history_heading()}</h2>
      <p class="mt-1 text-sm text-ink-700">{m.agency_history_intro()}</p>
      <ol class="mt-5 space-y-0 border-l-2 border-paper-200 pl-5">
        {#each [...historyRows].reverse() as event}
          {@const isRemoved = event.removed.length > 0 && event.added.length === 0}
          {@const isAdded = event.added.length > 0}
          <li class="relative pb-5 last:pb-0">
            <!-- Timeline dot — added/removed colors match the site-wide
                 growth/decline convention (/timeline's delta bars use the
                 same pairing: WSO green for added, rose for removed). -->
            <span
              class="absolute -left-[1.8125rem] top-0.5 flex h-4 w-4 items-center justify-center rounded-full border-2 border-paper-50"
              style={`background: ${isRemoved ? '#BE6079' : isAdded ? '#5E9148' : 'var(--color-ink-500)'}; box-shadow: 0 0 0 2px ${isRemoved ? 'rgba(190, 96, 121, 0.3)' : isAdded ? 'rgba(94, 145, 72, 0.3)' : 'rgba(122, 113, 96, 0.3)'};`}
            ></span>
            <time class="block text-xs font-semibold uppercase tracking-wider text-ink-500">
              {dateFmt(event.date)}
            </time>
            {#if event.flagFirstSeen}
              <p class="mt-0.5 text-xs text-ink-500">{m.agency_first_seen()} · {dateFmt(event.detectionDate)}</p>
            {/if}
            <ul class="mt-1 space-y-0.5">
              {#each event.added as model}
                <li class="flex items-center gap-1.5 text-sm text-ink-700">
                  <span class="font-bold" style="color: #5E9148;">+</span>
                  <span>{model}</span>
                </li>
              {/each}
              {#each event.removed as model}
                <li class="flex items-center gap-1.5 text-sm text-ink-500 line-through">
                  <span class="font-bold no-underline" style="color: #BE6079; text-decoration: none;">−</span>
                  <span>{model}</span>
                </li>
              {/each}
            </ul>
          </li>
        {/each}
      </ol>
    </section>
  {/if}

  <!-- Data provenance -->
  <p class="mt-6 text-xs text-ink-500">
    {#if agency.snapshot_date}Data last updated {dateFmt(agency.snapshot_date)}.{/if}
    {#if agency.ori} ORI: <span class="font-mono">{agency.ori}</span>.{/if}
  </p>

  <!-- Dive deeper -->
  <section class="mt-10">
    <h2 class="font-serif text-xl font-bold text-ink-900">{m.agency_records_heading()}</h2>
    <p class="mt-2 text-ink-700"><Gloss text={m.agency_records_intro()} {seen} /></p>

    {#if muckrock.requests.length > 0}
      <div class="mt-5">
        <p class="text-sm font-semibold text-ink-700">{m.agency_records_matched_intro()}</p>
        <ul class="mt-3 space-y-3">
          {#each muckrock.requests as req}
            <li class="overflow-hidden rounded-lg border border-paper-200 shadow-sm">
              <div class="flex items-baseline justify-between gap-4 bg-paper-100 px-4 py-2">
                <p class="font-sans text-xs font-bold uppercase tracking-widest text-ink-700">
                  {req.status === "done" && req.datetime_done
                    ? m.agency_records_completed_on({ date: dateFmt(req.datetime_done) ?? "" })
                    : statusLabel(req.status)}
                </p>
                <p class="text-xs text-ink-500">MuckRock #{req.foia_id}</p>
              </div>
              <div class="bg-paper-50 px-4 py-3">
                <a
                  href={req.absolute_url}
                  target="_blank"
                  rel="noreferrer"
                  class="text-sm font-semibold leading-relaxed text-ink-900 no-underline hover:underline"
                >"{req.title}"</a>
                <p class="mt-1.5">
                  <a
                    href={req.absolute_url}
                    target="_blank"
                    rel="noreferrer"
                    class="text-xs font-semibold no-underline hover:underline"
                  >{m.agency_records_view_on_muckrock()}</a>
                </p>
              </div>
            </li>
          {/each}
        </ul>
      </div>
    {/if}

    <ul class="mt-5 space-y-2 text-sm">
      <li>
        <a
          href={muckrock.reporter_guide.absolute_url}
          target="_blank"
          rel="noreferrer"
          class="font-semibold no-underline hover:underline"
        >{m.agency_records_guide_label()} →</a>
      </li>
      <li>
        <a
          href={MUCKROCK_SIGNUP_URL}
          target="_blank"
          rel="noreferrer"
          class="font-semibold no-underline hover:underline"
        >{m.agency_records_diy_cta()} →</a>
      </li>
    </ul>
  </section>

  <!-- 287(g) Encounter Reports — a separate section from "Dive deeper" on
       purpose: MuckRock above is about REQUESTING records; this is ICE's
       own already-published narrative content, a different kind of source
       entirely, and conflating the two would misrepresent this as
       independently obtained. -->
  {#if SHOW_SUCCESS_STORIES && successStories.length > 0}
    <section class="mt-10">
      <h2 class="font-serif text-xl font-bold text-ink-900">{m.agency_stories_heading()}</h2>
      <p class="mt-2 text-ink-700"><Gloss text={m.agency_stories_intro()} {seen} /></p>
      <p class="mt-2 text-xs italic leading-relaxed text-ink-500">{m.agency_stories_disclaimer()}</p>

      <ul class="mt-5 space-y-3">
        {#each successStories as story (story.id)}
          <li class="overflow-hidden rounded-lg border border-paper-200 shadow-sm">
            <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 bg-paper-100 px-4 py-2">
              <p class="font-sans text-xs font-bold uppercase tracking-widest text-ink-700">
                {story.date_encountered ? dateFmt(story.date_encountered) : m.agency_stories_date_unknown()}
              </p>
              {#if storyModelLabel(story.model_type)}
                <p class="text-xs text-ink-500">{storyModelLabel(story.model_type)}</p>
              {/if}
            </div>
            <div class="bg-paper-50 px-4 py-3">
              <p class="text-sm leading-relaxed text-ink-900">{story.raw_text}</p>
              <p class="mt-2 text-xs text-ink-500">
                {m.agency_stories_source_label({
                  period: story.source_period,
                  page: story.page_number ?? "—",
                })}
              </p>
            </div>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

</main>
