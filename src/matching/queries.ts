import type pg from "pg";
import type { XY } from "../domain/geometry.ts";

export const REQUIRED_SOURCES = [
  "tmr_structure_clearance",
  "osm_restriction",
  "osm_way_context",
  "osm_bridge",
] as const;

export type SnapshotMeta = {
  id: string;
  source: string;
  sourceUrl: string;
  licence: string;
  fetchedAt: string;
};

export async function activeSnapshots(pool: pg.Pool): Promise<Map<string, SnapshotMeta>> {
  const { rows } = await pool.query<{
    id: string;
    source: string;
    source_url: string;
    licence: string;
    fetched_at: Date;
  }>("SELECT id, source, source_url, licence, fetched_at FROM data_snapshot WHERE is_active");
  return new Map(
    rows.map((r) => [
      r.source,
      {
        id: r.id,
        source: r.source,
        sourceUrl: r.source_url,
        licence: r.licence,
        fetchedAt: r.fetched_at.toISOString(),
      },
    ]),
  );
}

const xy = (geojson: string): XY[] => {
  const g = JSON.parse(geojson) as { type: string; coordinates: number[] | number[][] };
  return g.type === "Point"
    ? [g.coordinates as XY]
    : (g.coordinates as number[][]).map((c) => [c[0]!, c[1]!]);
};

// The route is sent once per query as GeoJSON in WGS84 and converted to EPSG:7856 in PostGIS.
const ROUTE = "ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON($1), 4326), 7856)";

export type StructureRecord = {
  layer: number;
  objectId: number;
  structureId: string;
  name: string | null;
  clearanceMm: number | null;
  clearanceDate: string | null;
  recordUrl: string;
  xy: XY[];
};

export type WayRecord = { id: number; tags: Record<string, string>; xy: XY[] };

export type RestrictionRecord = {
  osmType: "node" | "way";
  osmId: number;
  kind: "maxheight" | "maxheight:physical" | "maxweight";
  rawValue: string;
  parseStatus: "value" | "none" | "unknown" | "invalid";
  valueMm: number | null;
  valueKg: number | null;
  name: string | null;
  xy: XY[];
};

export type RouteData = {
  routeXY: XY[];
  structures: StructureRecord[]; // within 45 m: candidates (15 m) plus records near OSM bridges (30 m)
  context: WayRecord[]; // OSM ways within 60 m of a candidate structure
  bridges: WayRecord[]; // OSM bridges within 5 m of the route
  restrictions: RestrictionRecord[]; // OSM limits within 5 m of the route
};

// Spatial prefilters. Each uses ST_DWithin on an indexed geometry column and the active snapshot.
export async function loadRouteData(
  pool: pg.Pool,
  routeGeoJson: string,
  snapshots: Map<string, SnapshotMeta>,
) {
  const sid = (s: string) => snapshots.get(s)!.id;
  const [route, structures, context, bridges, restrictions] = await Promise.all([
    pool.query<{ g: string }>(`SELECT ST_AsGeoJSON(${ROUTE}) AS g`, [routeGeoJson]),
    pool.query<{
      source_layer: number;
      source_object_id: string;
      structure_id: string;
      name: string | null;
      clearance_mm: number | null;
      clearance_date: Date | null;
      record_url: string;
      g: string;
    }>(
      `SELECT s.source_layer, s.source_object_id, s.structure_id, s.name, s.clearance_mm, s.clearance_date,
              s.record_url, ST_AsGeoJSON(s.geom) AS g
       FROM structure s
       WHERE s.snapshot_id = $2 AND ST_DWithin(s.geom, ${ROUTE}, 45)
       ORDER BY s.source_layer, s.source_object_id`,
      [routeGeoJson, sid("tmr_structure_clearance")],
    ),
    pool.query<{ osm_id: string; tags: Record<string, string>; g: string }>(
      `SELECT DISTINCT w.osm_id, w.tags, ST_AsGeoJSON(w.geom) AS g
       FROM structure s
       JOIN osm_way_context w ON w.snapshot_id = $3 AND ST_DWithin(w.geom, s.geom, 60)
       WHERE s.snapshot_id = $2 AND ST_DWithin(s.geom, ${ROUTE}, 15)
       ORDER BY w.osm_id`,
      [routeGeoJson, sid("tmr_structure_clearance"), sid("osm_way_context")],
    ),
    pool.query<{ osm_id: string; tags: Record<string, string>; g: string }>(
      `SELECT b.osm_id, b.tags, ST_AsGeoJSON(b.geom) AS g
       FROM osm_bridge b WHERE b.snapshot_id = $2 AND ST_DWithin(b.geom, ${ROUTE}, 5)
       ORDER BY b.osm_id`,
      [routeGeoJson, sid("osm_bridge")],
    ),
    pool.query<{
      osm_type: "node" | "way";
      osm_id: string;
      kind: RestrictionRecord["kind"];
      raw_value: string;
      parse_status: RestrictionRecord["parseStatus"];
      value_mm: number | null;
      value_kg: number | null;
      road_name: string | null;
      g: string;
    }>(
      `SELECT o.osm_type, o.osm_id, o.kind, o.raw_value, o.parse_status, o.value_mm, o.value_kg, o.road_name,
              ST_AsGeoJSON(o.geom) AS g
       FROM osm_restriction o WHERE o.snapshot_id = $2 AND ST_DWithin(o.geom, ${ROUTE}, 5)
       ORDER BY o.osm_type, o.osm_id, o.kind`,
      [routeGeoJson, sid("osm_restriction")],
    ),
  ]);

  const data: RouteData = {
    routeXY: xy(route.rows[0]!.g),
    structures: structures.rows.map((r) => ({
      layer: r.source_layer,
      objectId: Number(r.source_object_id),
      structureId: r.structure_id,
      name: r.name,
      clearanceMm: r.clearance_mm,
      clearanceDate: r.clearance_date ? r.clearance_date.toISOString() : null,
      recordUrl: r.record_url,
      xy: xy(r.g),
    })),
    context: context.rows.map((r) => ({ id: Number(r.osm_id), tags: r.tags, xy: xy(r.g) })),
    bridges: bridges.rows.map((r) => ({ id: Number(r.osm_id), tags: r.tags, xy: xy(r.g) })),
    restrictions: restrictions.rows.map((r) => ({
      osmType: r.osm_type,
      osmId: Number(r.osm_id),
      kind: r.kind,
      rawValue: r.raw_value,
      parseStatus: r.parse_status,
      valueMm: r.value_mm,
      valueKg: r.value_kg,
      name: r.road_name,
      xy: xy(r.g),
    })),
  };
  return data;
}
