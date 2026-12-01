<script lang="ts">
  // ── ?preview stage for the baked videos (/video/national, /video/new-agencies)
  // Wraps a 1080×1920 [data-video-canvas] in a handset bezel, scaled to fit,
  // with play/scrub controls beside it. Off (`preview` false) every wrapper is
  // display:contents, so the bake screenshots the bare canvas exactly as if
  // the stage weren't there. The page owns the clock: bind `t`, and render the
  // frame for it.
  export let preview = false;
  export let duration: number;
  export let t = 0;
  export let label = "";

  let innerWidth = 0;
  let innerHeight = 0;
  const BEZEL = 14; // handset bezel thickness around the screen (px)
  const PANEL_W = 300; // side controls column width (px)
  const STAGE_PAD = 32; // breathing room at the stage edges + gap (px)
  // Fit the 1080×1920 canvas into the space left after the bezel + controls.
  $: scale = preview && innerWidth && innerHeight
    ? Math.max(
        0.1,
        Math.min(
          (innerWidth - PANEL_W - STAGE_PAD * 3 - BEZEL * 2) / 1080,
          (innerHeight - STAGE_PAD * 2 - BEZEL * 2) / 1920,
        ),
      )
    : 1;

  // Instagram's chrome over a Reel: the header up top, the caption and handle
  // at the bottom, the action rail on the right. Sizes from the first live
  // post: the header is thinner than it looks, the caption reaches higher.
  let safeZones = false;

  let playing = false;
  let rafId = 0;
  let lastTs: number | null = null;

  function frame(ts: number) {
    if (lastTs == null) lastTs = ts;
    t = Math.min(duration, t + (ts - lastTs) / 1000);
    lastTs = ts;
    if (t >= duration) { playing = false; return; }
    rafId = requestAnimationFrame(frame);
  }
  function play() {
    if (t >= duration) t = 0;
    playing = true;
    lastTs = null;
    rafId = requestAnimationFrame(frame);
  }
  function pause() {
    playing = false;
    cancelAnimationFrame(rafId);
  }
</script>

<svelte:window bind:innerWidth bind:innerHeight />

<div class="stage" class:stage--preview={preview}>
  <div class="phone" style:padding={preview ? `${BEZEL}px` : null}>
    <div class="screen" style:width={preview ? `${1080 * scale}px` : null} style:height={preview ? `${1920 * scale}px` : null}>
      <div class="scaler" style:transform={preview ? `scale(${scale})` : null}>
        <slot />
        {#if preview && safeZones}
          <div class="safe safe--top" aria-hidden="true"></div>
          <div class="safe safe--bottom" aria-hidden="true"></div>
          <div class="safe safe--rail" aria-hidden="true"></div>
        {/if}
      </div>
    </div>
  </div>

  {#if preview}
    <div class="controls">
      <button type="button" class="btn" on:click={() => (playing ? pause() : play())}>
        {playing ? "❚❚ Pause" : "▶ Play"}
      </button>
      <input type="range" min="0" max={duration} step="0.02" bind:value={t} on:input={pause} aria-label="Storyboard time" />
      <div class="readout">
        {#if label}<span class="scene">{label}</span>{/if}
        <span class="time">{t.toFixed(1)}s / {duration.toFixed(1)}s</span>
      </div>
      <label class="toggle"><input type="checkbox" bind:checked={safeZones} /> Instagram overlay</label>
      <slot name="controls" />
    </div>
  {/if}
</div>

<style>
  /* Invisible in the bake; a centered desktop layout in preview, phone on the
     left and controls on the right. */
  .stage,
  .phone,
  .screen,
  .scaler {
    display: contents;
  }
  .stage--preview {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 32px;
    width: 100vw;
    height: 100vh;
    overflow: hidden;
    background: radial-gradient(ellipse 90% 90% at 50% 30%, #1a2330, #0a0d12 70%);
  }
  .stage--preview .phone {
    display: block;
    flex: 0 0 auto;
    border-radius: 44px;
    background: linear-gradient(160deg, #2a2f37, #14171c);
    box-shadow:
      0 0 0 2px rgba(255, 255, 255, 0.06) inset,
      0 24px 60px rgba(0, 0, 0, 0.6);
  }
  .stage--preview .screen {
    display: block;
    position: relative;
    overflow: hidden;
    border-radius: 32px;
    background: #0c1117;
  }
  /* A transform leaves the layout box at 1080×1920, so the screen sizes itself
     and the canvas scales from the top-left corner to fill it. */
  .stage--preview .scaler {
    display: block;
    position: relative;
    width: 1080px;
    height: 1920px;
    transform-origin: top left;
  }

  .safe {
    position: absolute;
    background: rgba(12, 17, 23, 0.35);
    pointer-events: none;
  }
  .safe--top {
    left: 0;
    right: 0;
    top: 0;
    height: 110px;
  }
  .safe--bottom {
    left: 0;
    right: 0;
    bottom: 0;
    height: 400px;
  }
  .safe--rail {
    right: 0;
    top: 110px;
    bottom: 400px;
    width: 120px;
  }

  .controls {
    flex: 0 0 auto;
    align-self: center;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 18px;
    width: 300px;
    padding: 22px;
    border-radius: 18px;
    background: rgba(12, 17, 23, 0.92);
    border: 1px solid rgba(255, 255, 255, 0.08);
    box-shadow: 0 8px 30px rgba(0, 0, 0, 0.5);
    color: #e2e8f0;
  }
  .controls input[type="range"] {
    width: 100%;
    accent-color: #be6079;
    cursor: pointer;
  }
  .btn {
    padding: 12px 18px;
    border-radius: 10px;
    border: 0;
    background: #be6079;
    color: #ffffff;
    font-size: 22px;
    font-weight: 700;
    cursor: pointer;
  }
  .readout {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-family: "JetBrains Mono", ui-monospace, monospace;
  }
  .scene {
    font-size: 18px;
    font-weight: 600;
  }
  .time {
    font-size: 16px;
    color: #94a3b8;
    font-variant-numeric: tabular-nums;
  }
  .toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 15px;
    cursor: pointer;
  }
</style>
