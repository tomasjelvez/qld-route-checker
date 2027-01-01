// Offline analysis of the saved Phase 0 samples. Deterministic: same samples -> same output.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { OUTPUT_DIR, REVIEW_MARGIN_MM, ROUTES, SAMPLES_DIR, TMR_LAYERS } from "./config.ts";
import { decodePolyline6, lineLength, linesCross, nearestOnLine, project, unproject, type XY } from "./geo.ts";
import {
  ambiguousMarginNote,
  classifyRelation,
  cumulativeLengths,
  findUnrecordedBridges,
  heightStatus,
  metresToMm,
  type OsmWay,
} from "./rules.ts";
import { validateTmrFeatures, type TmrFeature } from "./schema.ts";

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const isoDate = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString().slice(0, 10));

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(path.join(SAMPLES_DIR, file), "utf8")) as T;
}

export type Structure = TmrFeature & { layer: number; xy: XY[] };

export async function loadStructures() {
  const structures: Structure[] = [];
  const validation: Record<string, { total: number; valid: number; invalid: unknown[] }> = {};
  for (const layer of TMR_LAYERS) {
    const fc = await readJson<{ features: unknown[] }>(`tmr-layer-${layer}.geojson`);
    const report = validateTmrFeatures(fc.features);
    validation[layer] = { total: fc.features.length, valid: report.valid.length, invalid: report.invalid };
    for (const f of report.valid) {
      const coords = f.geometry.type === "LineString" ? f.geometry.coordinates : f.geometry.coordinates.flat();
      structures.push({ ...f, layer, xy: coords.map((c) => project([c[0], c[1]])) });
    }
  }
  return { structures, validation };
}

export async function loadOsmWays(): Promise<OsmWay[]> {
  const osm = await readJson<{
    elements: { type: string; id: number; tags?: Record<string, string>; geometry?: { lat: number; lon: number }[] }[];
  }>("osm-structure-context.json");
  const seen = new Set<number>();
  const ways: OsmWay[] = [];
  for (const e of osm.elements) {
    if (e.type !== "way" || !e.geometry || seen.has(e.id)) continue;
    seen.add(e.id);
    ways.push({ id: e.id, tags: e.tags ?? {}, xy: e.geometry.map((g) => project([g.lon, g.lat])) });
  }
  return ways.sort((a, b) => a.id - b.id);
}

export async function loadOsmBridges(): Promise<OsmWay[]> {
  const osm = await readJson<{
    elements: { type: string; id: number; tags?: Record<string, string>; geometry?: { lat: number; lon: number }[] }[];
  }>("osm-bridges-demo-area.json");
  return osm.elements
    .filter((e) => e.type === "way" && e.geometry)
    .map((e) => ({ id: e.id, tags: e.tags ?? {}, xy: e.geometry!.map((g) => project([g.lon, g.lat])) }))
    .sort((a, b) => a.id - b.id);
}

function profile(structures: Structure[]) {
  const byLayer: Record<string, unknown> = {};
  for (const layer of TMR_LAYERS) {
    const rows = structures.filter((s) => s.layer === layer);
    const fields = Object.keys(rows[0]?.properties ?? {}).sort();
    const nulls = Object.fromEntries(
      fields.map((k) => [k, rows.filter((r) => r.properties[k as keyof typeof r.properties] === null).length]),
    );
    const clearances = rows.map((r) => r.properties.vertical_clearance_m).filter((v): v is number => v !== null);
    const distinct = (k: keyof TmrFeature["properties"]) =>
      [...new Set(rows.map((r) => String(r.properties[k])))].sort();
    const dates = (k: "vertical_clearance_date" | "tmr_pub_date") => {
      const v = rows.map((r) => r.properties[k]).filter((x): x is number => x !== null).sort((a, b) => a - b);
      return {
        min: v.length ? new Date(v[0]).toISOString() : null,
        max: v.length ? new Date(v[v.length - 1]).toISOString() : null,
        distinctDays: [...new Set(v.map((x) => isoDate(x)))],
      };
    };
    const lengths = rows.map((r) => lineLength(r.xy)).sort((a, b) => a - b);
    const labelMismatch = rows
      .filter((r) => {
        const v = r.properties.vertical_clearance_m;
        if (v === null) return r.properties.label !== "Unknown";
        return Number.parseFloat(r.properties.label ?? "") !== v || !r.properties.label?.endsWith("m");
      })
      .map((r) => ({ objectid: r.properties.objectid, label: r.properties.label, value: r.properties.vertical_clearance_m }));
    byLayer[layer] = {
      count: rows.length,
      fields,
      nulls,
      geometryTypes: [...new Set(rows.map((r) => r.geometry.type))],
      vertices: { min: Math.min(...rows.map((r) => r.xy.length)), max: Math.max(...rows.map((r) => r.xy.length)) },
      lengthM: {
        min: round(lengths[0] ?? 0),
        median: round(lengths[Math.floor(lengths.length / 2)] ?? 0),
        max: round(lengths[lengths.length - 1] ?? 0),
      },
      clearanceM: clearances.length ? { min: Math.min(...clearances), max: Math.max(...clearances) } : null,
      clearanceNonPositive: rows.filter((r) => (r.properties.vertical_clearance_m ?? 1) <= 0).length,
      clearanceDecimals: [...new Set(clearances.map((v) => (String(v).split(".")[1] ?? "").length))].sort(),
      structureTypes: distinct("structure_type"),
      managers: distinct("structure_manager"),
      recordSources: distinct("record_source"),
      verticalClearanceDate: dates("vertical_clearance_date"),
      tmrPubDate: dates("tmr_pub_date"),
      labelMismatch,
    };
  }

  // Duplicates: structure_id repeated within or across layers.
  const groups = new Map<string, Structure[]>();
  for (const s of structures) groups.set(s.properties.structure_id, [...(groups.get(s.properties.structure_id) ?? []), s]);
  const dupGroups = [...groups.entries()].filter(([, v]) => v.length > 1).sort(([a], [b]) => a.localeCompare(b));
  const duplicates = {
    distinctStructureIds: groups.size,
    records: structures.length,
    structureIdsWithMultipleRecords: dupGroups.length,
    acrossLayers: dupGroups.filter(([, v]) => new Set(v.map((s) => s.layer)).size > 1).length,
    differingClearance: dupGroups.filter(([, v]) => new Set(v.map((s) => s.properties.vertical_clearance_m)).size > 1)
      .length,
    examples: dupGroups.slice(0, 8).map(([id, v]) => ({
      structure_id: id,
      records: v.map((s) => ({
        layer: s.layer,
        objectid: s.properties.objectid,
        name: s.properties.structure_name,
        clearance: s.properties.vertical_clearance_m,
        lengthM: round(lineLength(s.xy)),
      })),
    })),
    objectIdsUniqueAcrossLayers: new Set(structures.map((s) => s.properties.objectid)).size === structures.length,
  };
  return { byLayer, duplicates };
}

export async function matchRoute(
  routeId: string,
  structures: Structure[],
  osm: OsmWay[],
  bridges: OsmWay[],
  vehicleHeightM: number,
) {
  const res = await readJson<{
    trip: { summary: { length: number }; legs: { shape: string; maneuvers: { street_names?: string[]; begin_shape_index: number; end_shape_index: number }[] }[] };
  }>(`valhalla-${routeId}.json`);
  const leg = res.trip.legs[0];
  const lonlat = decodePolyline6(leg.shape);
  const route = lonlat.map(project);
  const cum = cumulativeLengths(route);
  const streetAt = (alongM: number) => {
    const idx = cum.findIndex((c) => c >= alongM);
    const m = leg.maneuvers.find((mm) => idx >= mm.begin_shape_index && idx <= mm.end_shape_index);
    return m?.street_names?.join(" / ") ?? null;
  };
  const vehicleMm = metresToMm(vehicleHeightM)!;
  const findings = [];
  for (const s of structures) {
    const osmNear = osm.filter((w) => w.xy.some((p) => Math.hypot(p[0] - s.xy[0][0], p[1] - s.xy[0][1]) < 400));
    const rel = classifyRelation(s.xy, route, cum, osmNear);
    if (!rel) continue;
    const clearanceMm = metresToMm(s.properties.vertical_clearance_m);
    const excluded = rel.relation === "over" || rel.relation === "adjacent";
    findings.push({
      source: "tmr",
      osmWays: [] as number[],
      layer: s.layer,
      objectid: s.properties.objectid,
      structureId: s.properties.structure_id,
      name: s.properties.structure_name,
      clearanceM: s.properties.vertical_clearance_m,
      onRoads: s.properties.on_roads,
      overRoads: s.properties.over_roads,
      routeStreet: streetAt(rel.alongRouteM),
      relation: rel.relation,
      status: excluded ? "excluded" : heightStatus(clearanceMm, vehicleMm, rel.relation, REVIEW_MARGIN_MM),
      marginMm: clearanceMm === null ? null : clearanceMm - vehicleMm,
      alongRouteM: Math.round(rel.alongRouteM),
      minDistanceM: round(rel.minDistanceM),
      overlapFraction: round(rel.overlapFraction, 2),
      crossingAngleDeg: rel.crossingAngleDeg === null ? null : Math.round(rel.crossingAngleDeg),
      osmEvidence: rel.osmEvidence,
      reason:
        rel.relation === "ambiguous" ? `${rel.reason} ${ambiguousMarginNote(clearanceMm, vehicleMm)}` : rel.reason,
      lonLat: [round(s.properties.longitude, 6), round(s.properties.latitude, 6)],
    });
  }
  for (const b of findUnrecordedBridges(route, cum, bridges, structures.map((s) => s.xy))) {
    const [lon, lat] = unproject(b.lonLatPoint);
    findings.push({
      source: "osm",
      osmWays: b.osmWays,
      layer: null,
      objectid: null,
      structureId: null,
      name: b.names.join(" / "),
      clearanceM: null,
      onRoads: null,
      overRoads: null,
      routeStreet: streetAt(b.alongRouteM),
      relation: b.relation,
      status: heightStatus(null, vehicleMm, b.relation, REVIEW_MARGIN_MM),
      marginMm: null,
      alongRouteM: Math.round(b.alongRouteM),
      minDistanceM: 0,
      overlapFraction: 0,
      crossingAngleDeg: Math.round(b.crossingAngleDeg),
      osmEvidence: b.osmWays,
      reason: b.reason,
      lonLat: [round(lon, 6), round(lat, 6)],
    });
  }
  findings.sort(
    (a, b) =>
      a.alongRouteM - b.alongRouteM ||
      (a.objectid ?? 0) - (b.objectid ?? 0) ||
      (a.osmWays[0] ?? 0) - (b.osmWays[0] ?? 0),
  );
  const tally: Record<string, number> = {};
  for (const f of findings) tally[`${f.relation}/${f.status}`] = (tally[`${f.relation}/${f.status}`] ?? 0) + 1;
  return {
    routeId,
    vehicleHeightM,
    routeLengthKm: res.trip.summary.length,
    routeVertices: lonlat.length,
    routeGeometryLengthKm: round(cum[cum.length - 1] / 1000, 3),
    tally,
    findings,
  };
}

// Compare TMR clearance with OSM maxheight on highway ways that cross the structure line.
function osmComparison(structures: Structure[], osm: OsmWay[]) {
  const rows = [];
  for (const s of structures) {
    for (const w of osm) {
      if (!w.tags.highway || !w.tags.maxheight || !linesCross(s.xy, w.xy)) continue;
      const osmM = Number.parseFloat(w.tags.maxheight);
      rows.push({
        objectid: s.properties.objectid,
        name: s.properties.structure_name,
        tmrM: s.properties.vertical_clearance_m,
        osmWay: w.id,
        osmRoad: w.tags.name ?? w.tags.ref ?? w.tags.highway,
        osmMaxheight: w.tags.maxheight,
        diffM: s.properties.vertical_clearance_m === null || Number.isNaN(osmM) ? null : round(osmM - s.properties.vertical_clearance_m, 2),
      });
    }
  }
  const numeric = rows.filter((r) => r.diffM !== null);
  return {
    pairs: rows.length,
    equal: numeric.filter((r) => r.diffM === 0).length,
    osmHigher: numeric.filter((r) => r.diffM! > 0).length,
    osmLower: numeric.filter((r) => r.diffM! < 0).length,
    tmrNullWithOsmValue: rows.filter((r) => r.tmrM === null).length,
    nonNumericOsm: rows.filter((r) => r.tmrM !== null && r.diffM === null).length,
    rows: rows.sort((a, b) => a.objectid - b.objectid || a.osmWay - b.osmWay),
  };
}

// BCC points vs nearest TMR structure line.
function bccComparison(structures: Structure[], bcc: { properties: Record<string, unknown> }[]) {
  return bcc.map((f) => {
    const p = project([f.properties.long as number, f.properties.lat as number]);
    let best = { d: Infinity, s: structures[0] };
    for (const s of structures) {
      const d = nearestOnLine(p, s.xy).distance;
      if (d < best.d) best = { d, s };
    }
    return {
      id: f.properties.restriction_id,
      description: f.properties.description,
      signedMin: f.properties.signed_clearance_min,
      nearestTmr: best.s.properties.structure_name,
      nearestTmrM: best.s.properties.vertical_clearance_m,
      distanceM: round(best.d),
    };
  });
}

async function main() {
  const { structures, validation } = await loadStructures();
  const osm = await loadOsmWays();
  const bridges = await loadOsmBridges();
  const data = profile(structures);
  const routes = [];
  for (const r of ROUTES) routes.push(await matchRoute(r.id, structures, osm, bridges, r.vehicle?.height ?? 4.3));
  const bcc = await readJson<{ features: { properties: Record<string, unknown>; geometry: { type: string } }[] }>(
    "bcc-road-height-restrictions.geojson",
  );
  const output = {
    validation,
    osmMaxheightComparison: osmComparison(structures, osm),
    bccVsTmr: bccComparison(structures, bcc.features),
    profile: data,
    osmContextWays: osm.length,
    routes,
    bcc: {
      count: bcc.features.length,
      geometryTypes: [...new Set(bcc.features.map((f) => f.geometry?.type))],
      signedClearanceMinValues: [...new Set(bcc.features.map((f) => f.properties.signed_clearance_min))].sort(),
      signedClearanceMaxValues: [...new Set(bcc.features.map((f) => f.properties.signed_clearance_max))].sort(),
      validationDates: [...new Set(bcc.features.map((f) => f.properties.validation_date))].sort(),
    },
  };
  await mkdir(OUTPUT_DIR, { recursive: true });
  await writeFile(path.join(OUTPUT_DIR, "analysis.json"), JSON.stringify(output, null, 2) + "\n");
  for (const r of routes) {
    console.log(`\n== ${r.routeId} (${r.routeLengthKm} km, vehicle ${r.vehicleHeightM} m)`, r.tally);
    for (const f of r.findings) {
      console.log(
        `  ${String(f.alongRouteM).padStart(6)}m ${f.source === "osm" ? `osm=${f.osmWays.join(",")}` : `L${f.layer} oid=${f.objectid}`} ${f.relation.padEnd(9)} ${f.status.padEnd(17)} ${f.clearanceM ?? "null"}m "${f.name}" street="${f.routeStreet}" | ${f.reason}`,
      );
    }
  }
  const invalid = Object.values(validation).reduce((n, v) => n + v.invalid.length, 0);
  console.log(`\nvalidated ${structures.length} structures, ${invalid} invalid; output in ${OUTPUT_DIR}/analysis.json`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
