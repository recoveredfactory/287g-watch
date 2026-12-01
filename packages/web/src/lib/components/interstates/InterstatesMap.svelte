<script lang="ts">
  import { onMount } from "svelte";
  import type { Map as MLMap, GeoJSONSource, ExpressionSpecification, FilterSpecification } from "maplibre-gl";
  import { ensurePmtilesProtocol, pmtilesBaseSource, PMTILES_GLYPHS } from "$lib/map/pmtiles";
  import { roadLayers } from "$lib/map/roads";
  import { STATE_NAMES } from "$lib/states";
  import { layerCount, type Model } from "$lib/interstates/model";
  import { RAMP, NONE } from "$lib/interstates/colors";

  type Here = { lon: number; lat: number; pt: [number, number] } | null;
  let {
    model,
    bits,
    focusRoute,
    sel,
    bounds,
    boundsKey,
    focusState,
    here,
    label,
    onhover,
    onpick,
  }: {
    model: Model;
    bits: Uint8Array;
    focusRoute: string | null;
    sel: Set<number>;
    bounds: [number, number, number, number];
    boundsKey: string;
    focusState: string | null;
    here: Here;
    label: string;
    onhover: (h: { seg: number; x: number; y: number } | null) => void;
    onpick: (seg: number | null) => void;
  } = $props();

  // Same land, sea and border colors as the homepage map (NationalMap).
  const C = { sea: "#BFC6CF", land: "#F8F8F9", state: "#656C75", stateLight: "#959CA5", county: "#DADEE2", text: "#393F46", halo: "rgba(253,253,253,0.9)", ink: "#191D21" };
  const LOWER48: [number, number, number, number] = [-125, 24.4, -66.95, 49.5];
  const FOCUS_FILTER_NONE: FilterSpecification = ["==", ["get", "r"], ""];

  let container: HTMLDivElement;
  let map: MLMap | null = $state(null);
  let ready = $state(false);

  const n: ExpressionSpecification = ["coalesce", ["feature-state", "n"], 0];
  const byCount = (w: [number, number, number, number]): ExpressionSpecification => ["match", n, 1, w[1], 2, w[2], 3, w[3], w[0]];
  // Line widths per layer count (none, one, two, three) at a few zooms: the national view matches the graphic.
  const STOPS: [number, [number, number, number, number]][] = [
    [2.5, [0.8, 1.8, 2.7, 3.6]],
    [3.5, [1.2, 2.8, 4.2, 5.6]],
    [6, [1.5, 3.4, 5, 6.6]],
    [10, [2.2, 4.5, 6.5, 8.5]],
    [14, [3, 6, 9, 12]],
  ];
  const zoomed = (f: (w: [number, number, number, number]) => ExpressionSpecification | number): ExpressionSpecification =>
    ["interpolate", ["linear"], ["zoom"], ...STOPS.flatMap(([z, w]) => [z, f(w)])] as ExpressionSpecification;

  const reduceMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const padding = () => {
    const w = container?.clientWidth ?? 800;
    const p = w < 600 ? 16 : 36;
    return { top: p, bottom: p, left: p, right: p };
  };
  let fitted: [number, number, number, number] = LOWER48;
  let userMoved = false;
  const fit = (b: [number, number, number, number], animate: boolean) => {
    fitted = b;
    userMoved = false;
    map?.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: padding(), duration: animate && !reduceMotion() ? 900 : 0, maxZoom: 11 });
  };

  onMount(() => {
    let destroyed = false;
    let ro: ResizeObserver | null = null;
    (async () => {
      const ml = await import("maplibre-gl");
      await ensurePmtilesProtocol(ml);
      if (destroyed) return;
      const m = new ml.Map({
        container,
        style: {
          version: 8,
          sources: {},
          glyphs: PMTILES_GLYPHS,
          layers: [{ id: "background", type: "background", paint: { "background-color": C.sea } }],
        },
        bounds: [[LOWER48[0], LOWER48[1]], [LOWER48[2], LOWER48[3]]],
        fitBoundsOptions: { padding: padding() },
        maxZoom: 13,
        attributionControl: { compact: true },
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
      });
      m.touchZoomRotate.disableRotation();
      m.addControl(new ml.NavigationControl({ showCompass: false }), "top-right");
      map = m;

      // A wheel over the national view scrolls the page; once zoomed in, it zooms the map.
      const floor = () => m.getZoom() <= m.getMinZoom() + 0.3;
      const syncGestures = () => (floor() ? m.scrollZoom.disable() : m.scrollZoom.enable());
      m.on("zoomend", syncGestures);

      m.on("load", async () => {
        m.setMinZoom(Math.max(1, m.getZoom() - 0.6));
        syncGestures();
        m.addSource("states", { type: "geojson", data: "/us-inset.geojson" });
        m.addLayer({ id: "state-fill", type: "fill", source: "states", filter: ["!", ["has", "inset"]], paint: { "fill-color": C.land } });
        m.addLayer({
          id: "state-line",
          type: "line",
          source: "states",
          filter: ["!", ["has", "inset"]],
          paint: { "line-color": C.stateLight, "line-width": 0.7, "line-opacity": ["interpolate", ["linear"], ["zoom"], 2, 0.5, 6, 0.9] },
        });
        m.addLayer({
          id: "state-focus",
          type: "line",
          source: "states",
          filter: ["==", ["get", "name"], ""],
          paint: { "line-color": C.ink, "line-width": 1.6 },
        });

        m.addSource("base", pmtilesBaseSource());
        // Our own interstates stand in for the basemap's, so only the other roads come from the tiles.
        // US and state highways only once zoomed into a region: at the national and route views they were noise.
        for (const layer of roadLayers()) {
          if (layer.id.startsWith("road-highway")) continue;
          m.addLayer(layer.id.startsWith("road-major") ? { ...layer, minzoom: 7 } : layer);
        }

        m.addSource("segs", {
          type: "geojson",
          data: {
            type: "FeatureCollection",
            features: model.segs.map((s) => ({
              type: "Feature" as const,
              id: s.i,
              properties: { r: model.routes[s.ri].r, main: model.routes[s.ri].main, st: s.st },
              geometry: { type: "LineString" as const, coordinates: s.coords },
            })),
          },
        });
        // Every interstate, colored by how many agencies with an agreement have jurisdiction over each stretch.
        const fade = { duration: reduceMotion() ? 0 : 450, delay: 0 };
        const line = { type: "line" as const, source: "segs", layout: { "line-cap": "round" as const, "line-join": "round" as const } };
        m.addLayer({ ...line, id: "seg-none", paint: { "line-color": NONE, "line-width": zoomed((w) => w[0]), "line-opacity": 0.9, "line-opacity-transition": fade } });
        m.addLayer({
          ...line,
          id: "seg-cover",
          paint: {
            "line-color": ["match", n, 1, RAMP[0], 2, RAMP[1], 3, RAMP[2], "rgba(0,0,0,0)"],
            "line-width": zoomed(byCount),
            "line-opacity": 1,
            "line-opacity-transition": fade,
          },
        });
        const label = {
          type: "symbol" as const,
          source: "segs",
          minzoom: 4.5,
          layout: {
            "symbol-placement": "line" as const,
            "symbol-spacing": 320,
            "text-field": ["get", "r"] as ExpressionSpecification,
            "text-font": ["Noto Sans Medium"],
            "text-size": 11,
            "text-letter-spacing": 0.02,
          },
        };
        const labelPaint = { "text-color": C.text, "text-halo-color": C.halo, "text-halo-width": 1.6, "text-opacity-transition": fade };
        m.addLayer({ ...label, id: "seg-label", filter: ["any", ["get", "main"], [">=", ["zoom"], 7]], paint: { ...labelPaint, "text-opacity": 1 } });

        // A picked route or state gets its own layers on top (filtered to it), so it reads on its own: a soft halo,
        // a white casing, heavier lines, its uncovered stretches in the legend's gray. Picking fades everything
        // else back to thin colorless lines. Only constant opacities change, which MapLibre transitions natively;
        // swapping data-driven paint every frame made it rebuild the tiles and, zoomed in, drop the layer.
        const FOCUS = 1.35;
        const none = FOCUS_FILTER_NONE;
        m.addLayer({
          ...line,
          id: "focus-halo",
          filter: none,
          paint: { "line-color": C.ink, "line-blur": 3, "line-width": zoomed((w) => ["+", ["*", byCount([w[0] + 1.4, w[1], w[2], w[3]]), FOCUS], 12]), "line-opacity": 0, "line-opacity-transition": fade },
        });
        m.addLayer({
          ...line,
          id: "focus-casing",
          filter: none,
          paint: { "line-color": "#ffffff", "line-width": zoomed((w) => ["+", ["*", byCount([w[0] + 1.4, w[1], w[2], w[3]]), FOCUS], 4]), "line-opacity": 0, "line-opacity-transition": fade },
        });
        m.addLayer({ ...line, id: "focus-none", filter: none, paint: { "line-color": NONE, "line-width": zoomed((w) => w[0] + 1.4), "line-opacity": 0, "line-opacity-transition": fade } });
        m.addLayer({
          ...line,
          id: "seg-sel",
          paint: {
            "line-color": C.ink,
            "line-width": zoomed((w) => ["case", ["==", ["feature-state", "sel"], 1], Math.max(w[3], 4) * FOCUS + 5, 0]),
            "line-opacity": 0.85,
          },
        });
        m.addLayer({
          ...line,
          id: "focus-cover",
          filter: none,
          paint: {
            "line-color": ["match", n, 1, RAMP[0], 2, RAMP[1], 3, RAMP[2], "rgba(0,0,0,0)"],
            "line-width": zoomed((w) => ["*", byCount(w), FOCUS]),
            "line-opacity": 0,
            "line-opacity-transition": fade,
          },
        });
        m.addLayer({ ...label, id: "focus-label", filter: none, paint: { ...labelPaint, "text-opacity": 0 } });

        const place = (id: string, minzoom: number, maxRank: number | null, size: any) =>
          m.addLayer({
            id,
            type: "symbol",
            source: "base",
            "source-layer": "places",
            minzoom,
            filter: maxRank === null ? ["==", ["get", "kind"], "locality"] : ["all", ["==", ["get", "kind"], "locality"], ["<=", ["get", "population_rank"], maxRank]],
            layout: {
              "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
              "text-font": ["Noto Sans Regular"],
              "text-size": size,
              "text-anchor": "top",
              "text-offset": [0, 0.4],
            },
            paint: { "text-color": C.text, "text-halo-color": C.halo, "text-halo-width": 1.5 },
          });
        place("places-major", 4, 7, ["interpolate", ["linear"], ["zoom"], 4, 10, 8, 13]);
        place("places-minor", 6, 9, ["interpolate", ["linear"], ["zoom"], 6, 9, 10, 12]);
        place("places-all", 8, null, 10);

        m.addSource("here", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        m.addLayer({
          id: "here-line",
          type: "line",
          source: "here",
          filter: ["==", ["geometry-type"], "LineString"],
          paint: { "line-color": C.ink, "line-width": 1.5, "line-dasharray": [2, 2] },
        });
        m.addLayer({
          id: "here-dot",
          type: "circle",
          source: "here",
          filter: ["==", ["geometry-type"], "Point"],
          paint: { "circle-radius": 6, "circle-color": C.ink, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 },
        });

        // Wide invisible lines: the hover and tap target.
        m.addLayer({ id: "seg-hit", type: "line", source: "segs", paint: { "line-color": "rgba(0,0,0,0)", "line-width": 14 } });
        m.on("mousemove", "seg-hit", (e) => {
          const f = e.features?.[0];
          if (f?.id === undefined) return;
          m.getCanvas().style.cursor = "pointer";
          onhover({ seg: Number(f.id), x: e.point.x, y: e.point.y });
        });
        m.on("mouseleave", "seg-hit", () => {
          m.getCanvas().style.cursor = "";
          onhover(null);
        });
        m.on("click", (e) => {
          const f = m.queryRenderedFeatures(e.point, { layers: ["seg-hit"] })[0];
          onpick(f?.id === undefined ? null : Number(f.id));
        });

        // County lines are what coverage changes at, but they're a big file: only once someone zooms in.
        const counties = () => {
          if (m.getZoom() < 6 || m.getSource("counties")) return;
          m.addSource("counties", { type: "geojson", data: "/us-inset-counties.geojson" });
          m.addLayer(
            { id: "county-line", type: "line", source: "counties", filter: ["!", ["has", "inset"]], minzoom: 6, paint: { "line-color": C.county, "line-width": 0.6 } },
            "state-line",
          );
        };
        m.on("zoomend", counties);

        ready = true;
      });

      // The box can settle after the first fit (fonts, the aspect ratio): refit, unless the reader has moved the map.
      m.on("movestart", (e) => {
        if ((e as { originalEvent?: Event }).originalEvent) userMoved = true;
      });
      ro = new ResizeObserver(() => {
        m.resize();
        if (ready && !userMoved) fit(fitted, false);
      });
      ro.observe(container);
    })();
    return () => {
      destroyed = true;
      clearTimeout(focusTimer);
      ro?.disconnect();
      map?.remove();
      map = null;
    };
  });

  // Feature state follows the data: only stretches whose value changed get touched.
  let prevN: Uint8Array = new Uint8Array(0);
  let prevSel = new Set<number>();
  $effect(() => {
    if (!ready || !map) return;
    const m = map;
    const first = prevN.length !== bits.length;
    const nextN = new Uint8Array(bits.length);
    for (let i = 0; i < bits.length; i++) {
      nextN[i] = layerCount(bits[i]);
      if (first || nextN[i] !== prevN[i]) m.setFeatureState({ source: "segs", id: i }, { n: nextN[i] });
    }
    prevN = nextN;
  });
  // Picking a route or state: point the focus layers at it and fade the rest back; clearing fades it all in again.
  let focusTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    if (!ready || !map) return;
    const m = map;
    const filter: FilterSpecification | null = focusRoute ? ["==", ["get", "r"], focusRoute] : focusState ? ["==", ["get", "st"], focusState] : null;
    clearTimeout(focusTimer);
    const on = filter !== null;
    if (filter) for (const id of ["focus-halo", "focus-casing", "focus-none", "focus-cover", "focus-label"]) m.setFilter(id, filter);
    m.setPaintProperty("seg-none", "line-opacity", on ? 0.45 : 0.9);
    m.setPaintProperty("seg-cover", "line-opacity", on ? 0 : 1);
    m.setPaintProperty("seg-label", "text-opacity", on ? 0 : 1);
    m.setPaintProperty("focus-halo", "line-opacity", on ? 0.1 : 0);
    m.setPaintProperty("focus-casing", "line-opacity", on ? 1 : 0);
    m.setPaintProperty("focus-none", "line-opacity", on ? 0.95 : 0);
    m.setPaintProperty("focus-cover", "line-opacity", on ? 1 : 0);
    m.setPaintProperty("focus-label", "text-opacity", on ? 1 : 0);
    if (!on) {
      focusTimer = setTimeout(() => {
        for (const id of ["focus-halo", "focus-casing", "focus-none", "focus-cover", "focus-label"]) m.getLayer(id) && m.setFilter(id, FOCUS_FILTER_NONE);
      }, 500);
    }
  });
  $effect(() => {
    if (!ready || !map) return;
    const m = map;
    for (const i of prevSel) if (!sel.has(i)) m.setFeatureState({ source: "segs", id: i }, { sel: 0 });
    for (const i of sel) if (!prevSel.has(i)) m.setFeatureState({ source: "segs", id: i }, { sel: 1 });
    prevSel = new Set(sel);
  });
  $effect(() => {
    if (!ready || !map) return;
    map.setFilter("state-focus", ["==", ["get", "name"], focusState ? STATE_NAMES[focusState] : ""]);
  });
  $effect(() => {
    if (!ready || !map) return;
    const src = map.getSource("here") as GeoJSONSource | undefined;
    src?.setData({
      type: "FeatureCollection",
      features: here
        ? [
            { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [[here.lon, here.lat], here.pt] } },
            { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [here.lon, here.lat] } },
          ]
        : [],
    });
  });
  // Re-frame when the subject changes (the key), not on every recompute of the same box.
  let lastKey = "";
  $effect(() => {
    if (!ready || !map) return;
    if (boundsKey === lastKey) return;
    const animate = lastKey !== "";
    lastKey = boundsKey;
    fit(bounds, animate);
  });

  export function resetView() {
    fit(LOWER48, true);
  }
</script>

<div bind:this={container} class="h-full w-full" role="region" aria-label={label}></div>
