// One road rule for every map (#343): the homepage, state and agency maps draw the same roads at the
// same zoom, each showing whatever suits the zoom it sits at. Interstates and US/state highways show
// from the national view, because agencies string along them; medium roads wait for city zoom and
// local streets for a town. All layers read the shared PMTiles `base` source (pmtilesBaseSource()).

import type { LineLayerSpecification } from "maplibre-gl";

export const ROAD_COLORS = {
  casing: "#FDFDFD",
  highway: "#7D8A99",
  majorCasing: "#FDFDFD",
  major: "#97A0AA",
  medium: "#C3C9CF",
};

// Zoomed in, the network gets dense, so the gray lightens from zoom 6 to 9; the national and state
// views keep the full color.
const lightenZoomedIn = (from: string, to: string) => ["interpolate", ["linear"], ["zoom"], 6, from, 9, to] as any;

const roads = { type: "line", source: "base", "source-layer": "roads" } as const;
const rounded = { "line-cap": "round", "line-join": "round" } as const;

export const roadLayers = (): LineLayerSpecification[] => [
  // Interstates. They fade in 3.5→4.5, where the homepage's static inset overlay fades out, so
  // there's a single highway at every zoom.
  {
    ...roads,
    id: "road-highway-casing",
    filter: ["==", ["get", "kind"], "highway"],
    layout: rounded,
    paint: {
      "line-color": ROAD_COLORS.casing,
      "line-width": ["interpolate", ["linear"], ["zoom"], 2, 1.8, 5, 2.6, 9, 4.6, 12, 6.4, 15, 8],
      "line-opacity": ["interpolate", ["linear"], ["zoom"], 3.5, 0, 4.5, 0.8],
    },
  },
  {
    ...roads,
    id: "road-highway-fill",
    filter: ["==", ["get", "kind"], "highway"],
    layout: rounded,
    paint: {
      "line-color": lightenZoomedIn(ROAD_COLORS.highway, "#A3ACB6"),
      "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.8, 5, 1.3, 9, 2.5, 12, 3.8, 15, 4.8],
      "line-opacity": ["interpolate", ["linear"], ["zoom"], 3.5, 0, 4.5, 0.95],
    },
  },
  // US/state highways: a faint hint at the national view, fuller as you zoom in, and always lighter
  // and thinner than the interstates so those read as the spine.
  {
    ...roads,
    id: "road-major-casing",
    minzoom: 3,
    filter: ["==", ["get", "kind"], "major_road"],
    layout: rounded,
    paint: {
      "line-color": ROAD_COLORS.majorCasing,
      "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.6, 5, 1.0, 9, 2.5, 12, 4.2, 15, 5.4],
      "line-opacity": ["interpolate", ["linear"], ["zoom"], 3.5, 0, 4.5, 0.6, 8, 0.8],
    },
  },
  {
    ...roads,
    id: "road-major-fill",
    minzoom: 3,
    filter: ["==", ["get", "kind"], "major_road"],
    layout: rounded,
    paint: {
      "line-color": lightenZoomedIn(ROAD_COLORS.major, "#BAC1C8"),
      "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.35, 5, 0.5, 9, 1.5, 12, 2.7, 15, 3.5],
      "line-opacity": ["interpolate", ["linear"], ["zoom"], 3.5, 0, 4.5, 0.7, 8, 0.95],
    },
  },
  // Medium roads at city zoom; below it they were what turned a map into a web of lines.
  {
    ...roads,
    id: "road-medium",
    minzoom: 9,
    filter: ["==", ["get", "kind"], "medium_road"],
    paint: {
      "line-color": ROAD_COLORS.medium,
      "line-width": ["interpolate", ["linear"], ["zoom"], 7, 0.3, 12, 1.6, 15, 2.6],
      "line-opacity": ["interpolate", ["linear"], ["zoom"], 9, 0, 10, 0.85],
    },
  },
  // Local streets once zoomed into a town, faint, so the grid reads as texture under the dots.
  {
    ...roads,
    id: "road-minor",
    minzoom: 11,
    filter: ["==", ["get", "kind"], "minor_road"],
    paint: {
      "line-color": ROAD_COLORS.medium,
      "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.25, 14, 1, 16, 1.8],
      "line-opacity": ["interpolate", ["linear"], ["zoom"], 11, 0, 12.5, 0.6],
    },
  },
];
