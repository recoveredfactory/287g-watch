<script lang="ts">
  import { getLocale } from "$lib/paraglide/runtime";
  import { m } from "$lib/paraglide/messages.js";
  import { VOTE_COLORS } from "$lib/colors";
  import type { AgencyElections, Candidate, Party } from "$lib/elections";
  import { localizeHref } from "$lib/localizeHref";
  import BallotIcon from "$lib/components/BallotIcon.svelte";

  export let elections: AgencyElections;
  export let agencyName: string;
  export let agencySlug: string;
  export let state: string;
  export let stateName: string;
  export let county: string | null;
  export let municipal: boolean;
  export let pageUrl: string;

  // Every sheriff status rests on Bolts' table, so each one carries a way to tell us it is wrong.
  const CONTACT = "davideads@recoveredfactory.net";

  const localeTag = getLocale() === "es" ? "es-MX" : "en-US";
  const num = new Intl.NumberFormat(localeTag);
  const points = new Intl.NumberFormat(localeTag, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const percent = new Intl.NumberFormat(localeTag, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const dayFmt = new Intl.DateTimeFormat(localeTag, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

  // "Baldwin County" reads as "el condado de Baldwin" in Spanish; a name that is not a county or
  // parish (a Virginia city, say) keeps its own name in both languages.
  $: countyKind = /\s+(County|Parish)$/i.exec(county ?? "");
  $: countyHeading = countyKind
    ? m.elections_county_heading({ county: getLocale() === "es" ? county!.slice(0, countyKind.index) : county! })
    : m.elections_place_heading({ place: county ?? "" });
  $: vote = elections.countyVote;
  type VoteShare = { key: keyof typeof VOTE_COLORS; label: string; votes: number; share: number };
  $: parties = vote ? partiesOf(vote) : [];
  function partiesOf(v: NonNullable<AgencyElections["countyVote"]>): VoteShare[] {
    const other = v.total - v.trump - v.harris;
    return [
      { key: "trump", label: m.elections_party_trump(), votes: v.trump, share: v.trump / v.total },
      { key: "harris", label: m.elections_party_harris(), votes: v.harris, share: v.harris / v.total },
      { key: "other", label: m.elections_party_other(), votes: other, share: other / v.total },
    ];
  }
  $: lead = vote ? (vote.trump - vote.harris) / vote.total : 0;
  $: barLabel = parties.map((p) => `${p.label} ${percent.format(p.share)}`).join(", ");
  $: race = elections.race;
  $: raceDate = race?.election.date ? dayFmt.format(new Date(race.election.date)) : "";
  $: runoffDate = race?.election.runoff ? dayFmt.format(new Date(race.election.runoff)) : "";
  // Election Day produced no majority and the runoff has not been held yet.
  $: runoffAhead = !!race?.election.runoff && !race.election.runoff_past;
  // Arkansas leaves an unopposed sheriff off the ballot, so a county there with no candidates
  // on file most likely had no race: it never "was on the ballot" and will never have results.
  $: offBallotNoList = !!race && race.election.status === "on_ballot" && race.election.unopposed_off_ballot && !race.candidates;
  $: headline = race ? claimFor(race.election, raceDate, offBallotNoList) : "";
  // Arkansas's rule reads as a note under the date rather than as part of the headline.
  $: note = race && race.election.status === "on_ballot" && race.election.unopposed_off_ballot && (!race.election.past || offBallotNoList) ? m.elections_sheriff_unopposed_off_ballot_note() : "";
  $: claim = note ? `${headline} ${note}` : headline;
  function claimFor(e: NonNullable<AgencyElections["race"]>["election"], date: string, noList: boolean): string {
    switch (e.status) {
      case "on_ballot":
        if (e.past && !noList) return m.elections_sheriff_past({ date });
        return e.unopposed_off_ballot ? m.elections_sheriff_upcoming_unopposed_off_ballot({ date }) : m.elections_sheriff_upcoming({ date });
      case "special":
        return e.date ? m.elections_sheriff_special_dated({ date }) : m.elections_sheriff_special();
      case "decided":
        return e.how === "sole" ? m.elections_sheriff_decided_sole({ date }) : m.elections_sheriff_decided({ date });
      case "none":
        return m.elections_sheriff_none();
      case "not_elected":
        return m.elections_sheriff_not_elected();
    }
  }
  // A race this year, which leads the block; otherwise the status is one line.
  $: hasRace = !!race && race.election.status !== "none" && race.election.status !== "not_elected";
  // A race with voting still to come, where an official candidate list would belong.
  $: raceAhead = !!race && (!race.election.past || runoffAhead) && (race.election.status === "on_ballot" || race.election.status === "special");
  // Voting is over and no candidate is marked the winner yet: held, not pulled, or no list on file.
  $: resultsPending = !!race && !!race.election.past && (race.election.status === "on_ballot" || race.election.status === "special")
    && !offBallotNoList && !runoffAhead && !race.candidates?.candidates.some((c) => c.status === "winner");
  $: voterLink = elections.voterInfo;
  // vote.gov, the federal government's page that sends each state's voters to its own registration.
  $: registerHref = `https://vote.gov/register/${stateName.toLowerCase().replace(/\s+/g, "-")}/`;
  $: office = race?.office ?? null;

  const partyLabel = (party: Party | null) => {
    switch (party) {
      case "R": return m.elections_party_republican();
      case "D": return m.elections_party_democrat();
      case "LIB": return m.elections_party_libertarian();
      case "GRN": return m.elections_party_green();
      case "CON": return m.elections_party_constitution();
      case "IND": return m.elections_party_independent();
      case "UNA": return m.elections_party_unaffiliated();
      case "NP": return m.elections_party_nonpartisan();
      case "OTH": return m.elections_party_other_party();
      case null: return "";
    }
  };
  const candidateTag = (status: Candidate["status"]) => {
    switch (status) {
      case "unopposed": return m.elections_candidate_unopposed();
      case "nominee": return m.elections_candidate_nominee();
      case "winner": return m.elections_candidate_winner();
      case "defeated": return m.elections_candidate_defeated();
      case "advanced": return m.elections_candidate_advanced();
      case "candidate": return "";
    }
  };

  const mailto = (subject: string, body: string) => `mailto:${CONTACT}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  $: reportHref = mailto(
    m.elections_report_subject({ agency: agencyName }),
    m.elections_report_body({ agency: agencyName, county: county ?? "", state, url: pageUrl, claim }),
  );
  $: knowHref = mailto(
    m.elections_know_subject({ county: county ?? "", state }),
    m.elections_know_body({ county: county ?? "", state, url: pageUrl }),
  );
</script>

<section id="elections" class="mt-10 scroll-mt-24" aria-labelledby="elections-heading">
  <h2 id="elections-heading" class="font-serif text-xl font-bold text-ink-900">{m.elections_heading()}</h2>

  <!-- The ballot leads: who is running is the news, and the 2024 vote is context below it. -->
  {#if race}
    {@const sheriffHeading = race.ownOffice ? m.elections_sheriff_heading() : m.elections_county_sheriff_heading()}
    {#if hasRace}
      <div class="mt-4 rounded-lg border border-paper-200 p-4 sm:p-5">
        <h3 class="stat-label flex items-center gap-1.5"><BallotIcon size={14} />{sheriffHeading}</h3>
        <p class="mt-1.5 text-lg font-semibold leading-snug text-ink-900">{headline}</p>
        {#if note}<p class="mt-1 text-sm text-ink-700">{note}</p>{/if}
        {#if runoffAhead}<p class="mt-1 text-sm font-semibold text-ink-700">{m.elections_runoff_ahead({ date: runoffDate })}</p>{/if}
        {#if resultsPending}<p class="mt-1 text-sm font-semibold text-ink-700">{m.elections_results_pending()}</p>{/if}

        {#if race.candidates}
          <ul class="mt-4 grid gap-2 sm:grid-cols-2">
            {#each race.candidates.candidates as c (c.name)}
              <li class="rounded-md px-3 py-2.5" style="background: var(--color-paper-100);">
                <p class="text-lg font-bold leading-tight text-ink-900">{c.name}</p>
                {#if c.party || c.status !== "candidate" || c.signed_moa}
                  <p class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-700">
                    {#if c.party}<span>{partyLabel(c.party)}</span>{/if}
                    {#if c.status === "winner"}
                      <!-- The signer label's shape, filled gold, so the winner stands out from the muted tags. -->
                      <span class="inline-flex items-center gap-1 rounded border border-ink-900 bg-elected px-1.5 text-xs font-semibold text-ink-900">
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12.5l5 5 10-11" /></svg>
                        {candidateTag(c.status)}
                      </span>
                    {:else if c.status !== "candidate"}
                      <span class="rounded border border-paper-200 bg-paper-50 px-1.5 text-xs text-ink-700">{candidateTag(c.status)}</span>
                    {/if}
                    {#if c.signed_moa}
                      <span class="rounded border border-ink-900 px-1.5 text-xs font-semibold text-ink-900">{m.elections_candidate_signer()}</span>
                    {/if}
                  </p>
                {/if}
              </li>
            {/each}
          </ul>
          {#if race.candidates.partial}
            <p class="mt-3 text-sm text-ink-700">{m.elections_candidates_partial()}</p>
          {/if}
          <p class="mt-2 text-xs text-ink-500">
            <a href={race.candidates.source.url} target="_blank" rel="noreferrer" class="text-ink-500 hover:text-ink-900">{m.elections_candidates_source({ source: race.candidates.source.title })}</a>
            {#if race.candidates.source.archived}
              · <a href={race.candidates.source.archived} target="_blank" rel="noreferrer" class="text-ink-500 hover:text-ink-900">{m.elections_archived_copy()}</a>
            {/if}
          </p>
        {:else if raceAhead}
          <p class="mt-3 text-sm text-ink-700">
            {m.elections_no_candidates()}
            <a href={knowHref} class="ml-1 whitespace-nowrap font-semibold text-ink-700 no-underline hover:underline">{m.elections_know_candidates()}</a>
          </p>
        {/if}

        {#if raceAhead}
          <div class="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <a href={registerHref} target="_blank" rel="noreferrer" class="rounded border border-paper-200 bg-paper-50 px-4 py-2 text-center text-sm font-semibold text-ink-900 no-underline hover:bg-paper-100">{m.elections_link_register({ state: stateName })}</a>
            {#if voterLink}
              <a href={voterLink.url} target="_blank" rel="noreferrer" title={voterLink.title} class="rounded border border-paper-200 bg-paper-50 px-4 py-2 text-center text-sm font-semibold text-ink-900 no-underline hover:bg-paper-100">{m.elections_voter_info({ state: stateName })}</a>
            {/if}
          </div>
        {/if}

        {#if (office && office.slug !== agencySlug) || office?.website}
          <ul class="mt-4 space-y-1.5 text-sm">
            {#if office && office.slug !== agencySlug}
              <li><a href={localizeHref(`/agency/${office.slug}`)} class="font-semibold no-underline hover:underline">{m.elections_link_office({ office: office.name })}</a></li>
            {/if}
            {#if office?.website}
              <li><a href={office.website} target="_blank" rel="noreferrer" class="font-semibold no-underline hover:underline">{m.elections_link_office_site({ office: office.name })}</a></li>
            {/if}
          </ul>
        {/if}

        <p class="mt-4 text-xs">
          <a href={reportHref} class="font-semibold text-ink-500 no-underline hover:text-ink-900 hover:underline">{m.elections_sheriff_report()}</a>
        </p>
      </div>
    {:else}
      <h3 class="mt-4 text-sm font-semibold uppercase tracking-wider text-ink-500">{sheriffHeading}</h3>
      <p class="mt-2 text-ink-900">
        {claim}
        <a href={reportHref} class="ml-2 whitespace-nowrap text-xs font-semibold text-ink-500 no-underline hover:text-ink-900 hover:underline">{m.elections_sheriff_report()}</a>
      </p>
      {#if office && office.slug !== agencySlug}
        <p class="mt-2 text-sm"><a href={localizeHref(`/agency/${office.slug}`)} class="font-semibold no-underline hover:underline">{m.elections_link_office({ office: office.name })}</a></p>
      {/if}
    {/if}
  {/if}

  {#if vote}
    <h3 class="mt-8 text-sm font-semibold uppercase tracking-wider text-ink-500">{countyHeading}</h3>
    <div role="img" aria-label={barLabel} class="mt-3 flex h-2 overflow-hidden rounded-full bg-paper-200">
      {#each parties as party (party.key)}
        <span style="width: {party.share * 100}%; background: {VOTE_COLORS[party.key]};"></span>
      {/each}
    </div>
    <dl class="mt-3 grid grid-cols-3 gap-4">
      {#each parties as party (party.key)}
        <div>
          <dt class="stat-label flex items-center gap-1.5">
            <span class="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style="background: {VOTE_COLORS[party.key]};" aria-hidden="true"></span>
            {party.label}
          </dt>
          <dd class="mt-1 text-base font-semibold text-ink-900">{percent.format(party.share)}</dd>
          <dd class="mt-0.5 text-xs text-ink-500">{num.format(party.votes)}</dd>
        </div>
      {/each}
    </dl>
    <p class="mt-3 text-sm text-ink-700">
      {#if lead !== 0}
        {m.elections_margin({
          winner: lead > 0 ? m.elections_party_trump() : m.elections_party_harris(),
          runner_up: lead > 0 ? m.elections_party_harris() : m.elections_party_trump(),
          points: points.format(Math.abs(lead) * 100),
        })}
      {:else}
        {m.elections_margin_tie()}
      {/if}
      <span class="text-ink-500">{m.elections_votes_cast({ total: num.format(vote.total) })}</span>
    </p>
    {#if municipal}
      <p class="mt-1 text-xs italic text-ink-500">{m.elections_county_note_city()}</p>
    {/if}
  {/if}

  <p class="mt-6 text-xs text-ink-500">
    <span class="font-semibold">{m.elections_source_label()}:</span>
    {#if vote}
      <a href={elections.voteSource.url} target="_blank" rel="noreferrer" title={elections.voteSource.title} class="text-ink-500 hover:text-ink-900">{elections.voteSource.publisher}</a>
    {/if}
    {#if vote && race}·{/if}
    {#if race}
      <a href={elections.sheriffSource.url} target="_blank" rel="noreferrer" title={elections.sheriffSource.title} class="text-ink-500 hover:text-ink-900">{elections.sheriffSource.publisher}</a>
      {#if elections.stateSource}
        · <a href={elections.stateSource.url} target="_blank" rel="noreferrer" class="text-ink-500 hover:text-ink-900">{elections.stateSource.title}</a>
      {/if}
    {/if}
  </p>
</section>
