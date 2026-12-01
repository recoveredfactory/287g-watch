<script lang="ts">
  import { m } from "$lib/paraglide/messages.js";
  import { getLocale } from "$lib/paraglide/runtime";

  // Unlisted (#495): linked from the Claude connector directory and from /connect, not from the site's
  // navigation, and left out of the sitemap. Bump UPDATED with any change to the text.
  const UPDATED = new Date("2026-11-25T12:00:00Z");
  const CONTACT = "davideads@recoveredfactory.net";

  $: dateLocale = getLocale() === "es" ? "es-MX" : "en-US";
  $: updated = new Intl.DateTimeFormat(dateLocale, { dateStyle: "long", timeZone: "UTC" }).format(UPDATED);
  $: title = m.privacy_meta_title();
  $: description = m.privacy_meta_description();

  $: sections = [
    { heading: m.privacy_site_heading(), body: [m.privacy_site_visits(), m.privacy_site_language(), m.privacy_site_state(), m.privacy_site_third_parties()] },
    { heading: m.privacy_mcp_heading(), body: [m.privacy_mcp_collect(), m.privacy_mcp_where(), m.privacy_mcp_ip(), m.privacy_mcp_conversation()] },
    { heading: m.privacy_hosting_heading(), body: [m.privacy_hosting_body()] },
    { heading: m.privacy_dont_heading(), body: [m.privacy_dont_body()] },
  ];
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description} />
  <meta name="robots" content="noindex" />
</svelte:head>

<main id="main-content" class="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
  <h1 class="text-2xl font-black text-ink-900 sm:text-4xl">{m.privacy_heading()}</h1>
  <p class="mt-2 text-sm text-ink-700">{m.privacy_updated()}: {updated}</p>

  <div class="prose-editorial mt-6 sm:mt-8">
    <p>{m.privacy_intro()}</p>
    <p><strong>{m.privacy_short()}</strong></p>
  </div>

  {#each sections as section}
    <section class="mt-10 sm:mt-12">
      <h2 class="font-serif text-xl font-bold text-ink-900 sm:text-2xl">{section.heading}</h2>
      <div class="prose-editorial mt-3">
        {#each section.body as paragraph}
          <p>{paragraph}</p>
        {/each}
      </div>
    </section>
  {/each}

  <section class="mt-10 sm:mt-12">
    <h2 class="font-serif text-xl font-bold text-ink-900 sm:text-2xl">{m.privacy_contact_heading()}</h2>
    <div class="prose-editorial mt-3">
      <p>{m.privacy_contact_prefix()} <a href="mailto:{CONTACT}">{CONTACT}</a>.</p>
    </div>
  </section>
</main>
