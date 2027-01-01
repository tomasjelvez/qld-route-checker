// Builds src/routing/scenarios.json from real Valhalla routes saved in Phase 0.
// Saved scenarios keep the demo working when the routing service is down.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { decodePolyline } from "../src/routing/polyline.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const samples = path.join(ROOT, "data/phase0/samples");
const manifest = JSON.parse(readFileSync(path.join(samples, "manifest.json"), "utf8")) as {
  file: string;
  fetchedAt: string;
}[];

const SCENARIOS = [
  {
    id: "logan-river-car",
    title: "Logan River bridges: car route",
    description:
      "A car route along the local Pacific Highway at Loganholme passes under the M1 Logan River bridges.",
    profile: "car",
    sample: "valhalla-logan-pachwy-auto.json",
  },
  {
    id: "logan-river-truck",
    title: "Logan River bridges: truck route",
    description:
      "The same two points with the truck profile: the route uses the M1 and goes over the bridges.",
    profile: "truck",
    sample: "valhalla-logan-pachwy-truck.json",
  },
  {
    id: "gold-coast-port-truck",
    title: "Gold Coast to Port of Brisbane",
    description:
      "Truck route from Southport to the Port of Brisbane, including structures with no official record.",
    profile: "truck",
    sample: "valhalla-gc-port-truck.json",
  },
] as const;

const out = SCENARIOS.map((s) => {
  const res = JSON.parse(readFileSync(path.join(samples, s.sample), "utf8")) as {
    trip: { summary: { length: number }; legs: { shape: string }[] };
  };
  const entry = manifest.find((m) => m.file === s.sample);
  if (!entry) throw new Error(`${s.sample} is not in the manifest`);
  const coordinates = decodePolyline(res.trip.legs[0]!.shape);
  return {
    id: s.id,
    title: s.title,
    description: s.description,
    profile: s.profile,
    origin: coordinates[0],
    destination: coordinates[coordinates.length - 1],
    distanceM: Math.round(res.trip.summary.length * 1000),
    savedAt: entry.fetchedAt,
    source: "Valhalla public server (FOSSGIS), OpenStreetMap data",
    coordinates,
  };
});

writeFileSync(path.join(ROOT, "src/routing/scenarios.json"), JSON.stringify(out) + "\n");
console.log(out.map((s) => `${s.id}: ${s.coordinates.length} points, saved ${s.savedAt}`).join("\n"));
