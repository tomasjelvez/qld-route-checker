import { readFileSync } from "node:fs";
import path from "node:path";
import { decodePolyline, type LonLat } from "@/routing/polyline.ts";

// Real Valhalla routes saved in Phase 0.
export function savedRoute(id: string): LonLat[] {
  const file = path.resolve(import.meta.dirname, `../../data/phase0/samples/valhalla-${id}.json`);
  const res = JSON.parse(readFileSync(file, "utf8")) as { trip: { legs: { shape: string }[] } };
  return decodePolyline(res.trip.legs[0]!.shape);
}
