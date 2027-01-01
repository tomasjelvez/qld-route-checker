// Writes a GeoJSON with each reference case's route and structure line, for review on a map.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { OUTPUT_DIR, REPO_ROOT, SAMPLES_DIR, TMR_LAYERS } from "./config.ts";
import { decodePolyline6 } from "./geo.ts";

const cases = JSON.parse(await readFile(path.join(REPO_ROOT, "data/phase0/reference-cases.json"), "utf8")) as {
  id: string;
  routeId: string;
  structure: { source: "tmr" | "osm"; objectid?: number; osmWays?: number[]; name: string; clearanceM: number | null };
  expected: { relation: string; status: string };
  reason: string;
}[];
const structures = new Map<number, { geometry: unknown }>();
for (const layer of TMR_LAYERS) {
  const fc = JSON.parse(await readFile(path.join(SAMPLES_DIR, `tmr-layer-${layer}.geojson`), "utf8"));
  for (const f of fc.features) structures.set(f.properties.objectid, f);
}
const osmBridges = new Map<number, { type: "LineString"; coordinates: [number, number][] }>();
const osm = JSON.parse(await readFile(path.join(SAMPLES_DIR, "osm-bridges-demo-area.json"), "utf8")) as {
  elements: { id: number; geometry?: { lon: number; lat: number }[] }[];
};
for (const e of osm.elements) {
  if (e.geometry) osmBridges.set(e.id, { type: "LineString", coordinates: e.geometry.map((g) => [g.lon, g.lat]) });
}
const features = [];
for (const routeId of [...new Set(cases.map((c) => c.routeId))].sort()) {
  const res = JSON.parse(await readFile(path.join(SAMPLES_DIR, `valhalla-${routeId}.json`), "utf8"));
  features.push({
    type: "Feature",
    properties: { kind: "route", routeId, stroke: "#2563eb" },
    geometry: { type: "LineString", coordinates: decodePolyline6(res.trip.legs[0].shape) },
  });
}
const colour: Record<string, string> = {
  conflict: "#dc2626",
  review: "#d97706",
  no_data: "#6b7280",
  no_known_conflict: "#16a34a",
  excluded: "#7c3aed",
};
for (const c of cases) {
  features.push({
    type: "Feature",
    properties: {
      kind: "structure",
      source: c.structure.source,
      case: c.id,
      name: c.structure.name,
      clearanceM: c.structure.clearanceM,
      expected: `${c.expected.relation} / ${c.expected.status}`,
      reason: c.reason,
      stroke: colour[c.expected.status],
      "stroke-width": 6,
    },
    geometry:
      c.structure.source === "tmr"
        ? structures.get(c.structure.objectid!)!.geometry
        : osmBridges.get(c.structure.osmWays![0])!,
  });
}
await writeFile(
  path.join(OUTPUT_DIR, "reference-cases-map.geojson"),
  JSON.stringify({ type: "FeatureCollection", features }) + "\n",
);
console.log(`wrote ${features.length} features`);
