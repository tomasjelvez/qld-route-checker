import type pg from "pg";
import { DEMO_AREA } from "../domain/area.ts";
import {
  assembleResult,
  type CheckResultCore,
  type HeightObservation,
  type SourceRef,
  type WeightObservation,
} from "../domain/findings.ts";
import { cumulativeLengths, type XY } from "../domain/geometry.ts";
import { DEFAULT_REVIEW_MARGIN_MM } from "../domain/height.ts";
import { matchRestrictions } from "../domain/osm-limits.ts";
import { findUnrecordedBridges, relate } from "../domain/relation.ts";
import { metresToMm, tonnesToKg } from "../domain/units.ts";
import { CheckError } from "./errors.ts";
import {
  activeSnapshots,
  loadRouteData,
  REQUIRED_SOURCES,
  type SnapshotMeta,
  type WayRecord,
} from "./queries.ts";

export type LonLat = [number, number];

export type Vehicle = { heightM: number; widthM: number; lengthM: number; massT: number };

export type CheckInput = {
  coordinates: LonLat[];
  vehicle: Vehicle;
  reviewMarginMm?: number;
};

export type Coverage = {
  height: "official_data_with_gaps";
  weight: "partial";
  width: "not_checked";
  length: "not_checked";
  legalAccess: "not_checked";
};

export const COVERAGE: Coverage = {
  height: "official_data_with_gaps",
  weight: "partial",
  width: "not_checked",
  length: "not_checked",
  legalAccess: "not_checked",
};

export type CheckResult = CheckResultCore & {
  routeLengthM: number;
  coverage: Coverage;
  // Where each finding / excluded structure sits on the route, for the map.
  positions: Record<string, LonLat>;
  // The stretch of input route each segment covers, in the same order as segments.
  segmentCoordinates: LonLat[][];
  dataFetchedAt: Record<string, string>;
};

const TMR_DATASET = "Structure clearances - Queensland (TMR)";
const OSM_DATASET = "OpenStreetMap";

export function validateRoute(coordinates: LonLat[]): void {
  if (coordinates.length < 2) throw new CheckError("INVALID_INPUT", "A route needs at least two points.");
  for (const [lon, lat] of coordinates) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
      throw new CheckError("INVALID_INPUT", "Route coordinates must be [longitude, latitude] in degrees.");
    }
    if (lon < DEMO_AREA.west || lon > DEMO_AREA.east || lat < DEMO_AREA.south || lat > DEMO_AREA.north) {
      // Never check part of a route without saying so.
      throw new CheckError("OUT_OF_AREA", "Part of the route is outside the area with loaded data.");
    }
  }
}

// Point on the input route at a distance along it, using the projected lengths.
function positionAt(coordinates: LonLat[], cum: number[], alongM: number): LonLat {
  const i = cum.findIndex((c) => c >= alongM);
  if (i === -1) return coordinates[coordinates.length - 1]!;
  if (i === 0) return coordinates[0]!;
  const t = (alongM - cum[i - 1]!) / (cum[i]! - cum[i - 1]! || 1);
  const [a, b] = [coordinates[i - 1]!, coordinates[i]!];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

// Part of the input route between two distances along it.
function sliceRoute(coordinates: LonLat[], cum: number[], fromM: number, toM: number): LonLat[] {
  const inner = coordinates.filter((_, i) => cum[i]! > fromM && cum[i]! < toM);
  return [positionAt(coordinates, cum, fromM), ...inner, positionAt(coordinates, cum, toM)];
}

const near = (ways: WayRecord[], line: XY[], radiusM: number) => {
  const xs = line.map((p) => p[0]);
  const ys = line.map((p) => p[1]);
  const [minX, maxX, minY, maxY] = [
    Math.min(...xs) - radiusM,
    Math.max(...xs) + radiusM,
    Math.min(...ys) - radiusM,
    Math.max(...ys) + radiusM,
  ];
  return ways.filter((w) => w.xy.some(([x, y]) => x >= minX && x <= maxX && y >= minY && y <= maxY));
};

export async function checkRoute(pool: pg.Pool, input: CheckInput): Promise<CheckResult> {
  validateRoute(input.coordinates);
  const vehicleHeightMm = metresToMm(input.vehicle.heightM);
  const massKg = tonnesToKg(input.vehicle.massT);
  if (vehicleHeightMm === null || massKg === null) {
    throw new CheckError("INVALID_INPUT", "Vehicle height and mass must be positive numbers.");
  }

  const snapshots = await activeSnapshots(pool);
  const missing = REQUIRED_SOURCES.filter((s) => !snapshots.has(s));
  if (missing.length > 0) {
    // Never return a clean route because data is missing.
    throw new CheckError(
      "DATA_UNAVAILABLE",
      "The reference data is not loaded, so the route cannot be checked.",
    );
  }
  const meta = (s: string) => snapshots.get(s) as SnapshotMeta;

  const routeGeoJson = JSON.stringify({ type: "LineString", coordinates: input.coordinates });
  const data = await loadRouteData(pool, routeGeoJson, snapshots);
  const route = data.routeXY;
  const cum = cumulativeLengths(route);
  const routeLengthM = cum[cum.length - 1]!;

  const height: HeightObservation[] = [];
  const tmrMeta = meta("tmr_structure_clearance");
  for (const s of data.structures) {
    const source: SourceRef = {
      kind: "tmr_structure",
      dataset: TMR_DATASET,
      recordId: `tmr:${s.layer}:${s.objectId}`,
      url: s.recordUrl,
      recordDate: s.clearanceDate,
      fetchedAt: tmrMeta.fetchedAt,
      licence: tmrMeta.licence,
      rawValue: null,
    };
    for (const r of relate(s.xy, route, near(data.context, s.xy, 60))) {
      height.push({
        origin: "tmr",
        groupKey: s.structureId,
        name: s.name,
        alongM: r.alongRouteM,
        relation: r.relation,
        relationReason: r.reason,
        clearanceMm: s.clearanceMm,
        source,
      });
    }
  }

  const bridgeMeta = meta("osm_bridge");
  for (const b of findUnrecordedBridges(
    route,
    data.bridges,
    data.structures.map((s) => s.xy),
  )) {
    height.push({
      origin: "osm_no_value",
      groupKey: null,
      name: b.names.join(" / "),
      alongM: b.alongRouteM,
      relation: b.relation,
      relationReason: b.reason,
      clearanceMm: null,
      source: {
        kind: "osm_bridge",
        dataset: OSM_DATASET,
        recordId: `osm:way/${b.osmWays[0]}`,
        url: `https://www.openstreetmap.org/way/${b.osmWays[0]}`,
        recordDate: null,
        fetchedAt: bridgeMeta.fetchedAt,
        licence: bridgeMeta.licence,
        rawValue: null,
      },
    });
  }

  const weight: WeightObservation[] = [];
  const restrictionMeta = meta("osm_restriction");
  const usable = data.restrictions.filter((r) => r.parseStatus !== "none");
  const hits = matchRestrictions(
    route,
    usable.map((r, i) => ({ id: i, xy: r.xy })),
  );
  for (const h of hits) {
    const r = usable[h.id]!;
    const source: SourceRef = {
      kind: "osm_restriction",
      dataset: OSM_DATASET,
      recordId: `osm:${r.osmType}/${r.osmId}:${r.kind}`,
      url: `https://www.openstreetmap.org/${r.osmType}/${r.osmId}`,
      recordDate: null,
      fetchedAt: restrictionMeta.fetchedAt,
      licence: restrictionMeta.licence,
      rawValue: r.rawValue,
    };
    if (r.kind === "maxweight") {
      weight.push({
        name: r.name,
        alongM: h.alongRouteM,
        spanM: [h.fromM, h.toM],
        relation: h.relation,
        parse: r.parseStatus === "value" ? "value" : r.parseStatus === "unknown" ? "unknown" : "invalid",
        limitKg: r.valueKg,
        source,
      });
    } else {
      const hasValue = r.parseStatus === "value" && r.valueMm !== null;
      height.push({
        origin: hasValue ? "osm_value" : "osm_no_value",
        groupKey: null,
        name: r.name,
        alongM: h.alongRouteM,
        spanM: [h.fromM, h.toM],
        relation: h.relation,
        relationReason: `OpenStreetMap tags the road the route uses with ${r.kind}=${r.rawValue}.`,
        clearanceMm: hasValue ? r.valueMm : null,
        source,
      });
    }
  }

  const core = assembleResult({
    routeLengthM,
    vehicle: { heightMm: vehicleHeightMm, massKg },
    reviewMarginMm: input.reviewMarginMm ?? DEFAULT_REVIEW_MARGIN_MM,
    height,
    weight,
  });

  const positions: Record<string, LonLat> = {};
  for (const f of [...core.findings, ...core.excluded]) {
    positions[f.id] = positionAt(input.coordinates, cum, f.distanceAlongRouteM);
  }
  return {
    ...core,
    routeLengthM: Math.round(routeLengthM),
    coverage: COVERAGE,
    positions,
    segmentCoordinates: core.segments.map((s) => sliceRoute(input.coordinates, cum, s.fromM, s.toM)),
    dataFetchedAt: Object.fromEntries([...snapshots.values()].map((s) => [s.source, s.fetchedAt])),
  };
}
