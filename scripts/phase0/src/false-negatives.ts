// Structures just outside the 15 m candidate buffer, to check the buffer does not miss an underpass.
// OSM bridges with no TMR record are handled by the analysis itself (findUnrecordedBridges).
import { readFile } from "node:fs/promises";
import path from "node:path";
import { CANDIDATE_BUFFER_M, ROUTES, SAMPLES_DIR } from "./config.ts";
import { decodePolyline6, lineToLineDistance, project } from "./geo.ts";
import { loadStructures } from "./analyze.ts";

const NEAR_MISS_MAX_M = 40;
const { structures } = await loadStructures();
const result: Record<string, unknown> = {};
for (const r of ROUTES) {
  const res = JSON.parse(await readFile(path.join(SAMPLES_DIR, `valhalla-${r.id}.json`), "utf8"));
  const route = decodePolyline6(res.trip.legs[0].shape).map(project);
  result[r.id] = structures
    .map((s) => ({ s, d: lineToLineDistance(s.xy, route) }))
    .filter((x) => x.d > CANDIDATE_BUFFER_M && x.d <= NEAR_MISS_MAX_M)
    .map((x) => ({
      objectid: x.s.properties.objectid,
      name: x.s.properties.structure_name,
      distanceM: Math.round(x.d * 10) / 10,
    }));
}
console.log(JSON.stringify(result, null, 1));
