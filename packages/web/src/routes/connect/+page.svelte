<script lang="ts">
  import { page } from "$app/stores";
  import { localizeHref } from "$lib/localizeHref";
  import { m } from "$lib/paraglide/messages.js";
  import { ogImage } from "$lib/ogImage";

  // The MCP lives at mcp.<site host> on every stage (sst.config.ts McpRouter);
  // local dev has no MCP of its own, so it shows production's.
  $: host = $page.url.hostname;
  $: endpoint = host.endsWith("recoveredfactory.net")
    ? `https://mcp.${host}/mcp`
    : "https://mcp.287g.recoveredfactory.net/mcp";

  // Verbatim technical constants (AGENTS.md exception): the command and the
  // config are what the tools consume, so they stay in English.
  $: claudeCode = `claude mcp add --transport http 287g-watch ${endpoint}`;
  $: cursorJson = JSON.stringify({ mcpServers: { "287g-watch": { url: endpoint } } }, null, 2);

  const CONTACT = "davideads@recoveredfactory.net";
  const LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";
  const ASKS = [m.connect_ask_1, m.connect_ask_2, m.connect_ask_3, m.connect_ask_4, m.connect_ask_5, m.connect_ask_6, m.connect_ask_7];
  const DATA = [m.connect_data_roster, m.connect_data_text, m.connect_data_ice, m.connect_data_news, m.connect_data_laws, m.connect_data_sheriffs];

  let copied = false;
  async function copy() {
    await navigator.clipboard.writeText(endpoint);
    copied = true;
    setTimeout(() => (copied = false), 2000);
  }

  $: title = m.connect_meta_title();
  $: description = m.connect_meta_description();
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
  <h1 class="text-2xl font-black text-ink-900 sm:text-4xl">{m.connect_heading()}</h1>

  <div class="prose-editorial mt-6 sm:mt-8">
    <p>{m.connect_intro()}</p>
    <p>{m.connect_intro_2()}</p>
  </div>

  <section class="mt-10 sm:mt-12">
    <h2 class="font-serif text-xl font-bold text-ink-900 sm:text-2xl">{m.connect_address_heading()}</h2>
    <p class="mt-2 text-ink-700">{m.connect_address_lead()}</p>
    <div class="mt-3 flex flex-wrap items-center gap-3">
      <code class="whitespace-nowrap rounded border border-paper-200 bg-paper-50 px-3 py-2 font-mono text-xs text-ink-900 sm:text-base">{endpoint}</code>
      <button
        type="button"
        on:click={copy}
        aria-label={m.connect_copy_label()}
        class="rounded bg-ink-900 px-4 py-2 text-sm font-semibold text-white hover:bg-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-500"
      >{copied ? m.connect_copied() : m.connect_copy()}</button>
    </div>
  </section>

  <section class="mt-10 sm:mt-12">
    <h2 class="font-serif text-xl font-bold text-ink-900 sm:text-2xl">{m.connect_setup_heading()}</h2>

    <h3 class="mt-5 font-semibold text-ink-900">{m.connect_setup_claude_heading()}</h3>
    <p class="mt-1 text-ink-700">{m.connect_setup_claude_body()}</p>

    <h3 class="mt-5 font-semibold text-ink-900">{m.connect_setup_code_heading()}</h3>
    <p class="mt-1 text-ink-700">{m.connect_setup_code_body()}</p>
    <pre class="mt-2 whitespace-pre-wrap break-all rounded border border-paper-200 bg-paper-50 p-3 font-mono text-xs text-ink-900 sm:text-sm"><code>{claudeCode}</code></pre>

    <h3 class="mt-5 font-semibold text-ink-900">{m.connect_setup_other_heading()}</h3>
    <p class="mt-1 text-ink-700">{m.connect_setup_other_body()}</p>
    <pre class="mt-2 overflow-x-auto rounded border border-paper-200 bg-paper-50 p-3 font-mono text-xs text-ink-900 sm:text-sm"><code>{cursorJson}</code></pre>

    <p class="mt-4 text-sm text-ink-500">{m.connect_setup_note()}</p>
  </section>

  <section class="mt-10 sm:mt-12">
    <h2 class="font-serif text-xl font-bold text-ink-900 sm:text-2xl">{m.connect_ask_heading()}</h2>
    <div class="prose-editorial mt-3">
      <p>{m.connect_ask_lead()}</p>
      <ul>
        {#each ASKS as ask}
          <li>{ask()}</li>
        {/each}
      </ul>
      <p>{m.connect_ask_followup()}</p>
      <p>{m.connect_ask_spanish()}</p>
    </div>
  </section>

  <section class="mt-10 sm:mt-12">
    <h2 class="font-serif text-xl font-bold text-ink-900 sm:text-2xl">{m.connect_data_heading()}</h2>
    <div class="prose-editorial mt-3">
      <ul>
        {#each DATA as item}
          <li>{item()}</li>
        {/each}
      </ul>
      <p>{m.connect_data_limits()}</p>
      <p>{m.connect_data_download_prefix()} <a href={localizeHref("/downloads")}>{m.connect_data_download_link()}</a>.</p>
    </div>
  </section>

  <section class="mt-10 sm:mt-12">
    <h2 class="font-serif text-xl font-bold text-ink-900 sm:text-2xl">{m.connect_check_heading()}</h2>
    <div class="prose-editorial mt-3">
      <p>{m.connect_check_body()}</p>
      <p>{m.connect_check_cite()}</p>
    </div>
  </section>

  <section class="mt-10 sm:mt-12">
    <h2 class="font-serif text-xl font-bold text-ink-900 sm:text-2xl">{m.connect_reuse_heading()}</h2>
    <div class="prose-editorial mt-3">
      <p>
        {m.connect_reuse_prefix()}
        <a href={LICENSE_URL} target="_blank" rel="noreferrer">{m.connect_reuse_link()}</a>{" "}{m.connect_reuse_suffix()}
      </p>
      <p>{m.connect_privacy()} <a href={localizeHref("/privacy")}>{m.connect_privacy_link()}</a>.</p>
      <p>{m.connect_contact_prefix()} <a href="mailto:{CONTACT}">{CONTACT}</a>.</p>
    </div>
  </section>
</main>
