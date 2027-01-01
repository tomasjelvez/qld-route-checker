// Exploratory: what does each TMR line follow? Compare with nearby OSM ways.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { SAMPLES_DIR, TMR_LAYERS } from "./config.ts";
import { validateTmrFeatures } from "./schema.ts";
import { axisDifference, lineAxis, lineLength, lineToLineDistance, linesCross, project, type XY } from "./geo.ts";

type OsmWay = { id: number; tags: Record<string, string>; geometry: { lat: number; lon: number }[] };
const osm = JSON.parse(await readFile(path.join(SAMPLES_DIR, "osm-structure-context.json"), "utf8")) as { elements: OsmWay[] };
const ways = osm.elements.filter((e) => e.geometry).map((w) => ({ ...w, xy: w.geometry.map((g) => project([g.lon, g.lat])) as XY[] }));
const only = process.argv[2];
for (const layer of TMR_LAYERS) {
  const fc = JSON.parse(await readFile(path.join(SAMPLES_DIR, `tmr-layer-${layer}.geojson`), "utf8"));
  const { valid } = validateTmrFeatures(fc.features);
  for (const f of valid) {
    if (only && !f.properties.structure_name?.toLowerCase().includes(only.toLowerCase())) continue;
    const coords = f.geometry.type === "LineString" ? f.geometry.coordinates : f.geometry.coordinates.flat();
    const xy = coords.map((c) => project([c[0], c[1]]));
    const ax = lineAxis(xy);
    const near = ways
      .map((w) => ({ w, d: lineToLineDistance(xy, w.xy), cross: linesCross(xy, w.xy) }))
      .filter((x) => x.d < 12)
      .map((x) => {
        // local axis of way near the structure
        let bestI = 1, bestD = Infinity;
        for (let i = 1; i < x.w.xy.length; i++) { const m: XY = [(x.w.xy[i-1][0]+x.w.xy[i][0])/2,(x.w.xy[i-1][1]+x.w.xy[i][1])/2]; const d = Math.hypot(m[0]-xy[0][0],m[1]-xy[0][1]); if (d<bestD){bestD=d;bestI=i;} }
        const wax = lineAxis([x.w.xy[bestI-1], x.w.xy[bestI]]);
        return { id: x.w.id, name: x.w.tags.name ?? x.w.tags.ref ?? "", hw: x.w.tags.highway ?? "rail:" + x.w.tags.railway, bridge: x.w.tags.bridge ?? "", tunnel: x.w.tags.tunnel ?? "", layer: x.w.tags.layer ?? "", mh: x.w.tags.maxheight ?? "", d: x.d.toFixed(1), rel: axisDifference(ax, wax) < 25 ? "PARALLEL" : x.cross ? "CROSS" : "oblique" };
      });
    console.log(`\n[L${layer} oid=${f.properties.objectid} sid=${f.properties.structure_id}] ${f.properties.structure_name} | ${f.properties.vertical_clearance_m} | on=${f.properties.on_roads} | over=${f.properties.over_roads} | len=${lineLength(xy).toFixed(0)}m pts=${coords.length}`);
    for (const n of near) console.log(`   ${n.rel.padEnd(8)} d=${n.d} way/${n.id} ${n.hw} "${n.name}" bridge=${n.bridge} tunnel=${n.tunnel} layer=${n.layer} maxheight=${n.mh}`);
  }
}
