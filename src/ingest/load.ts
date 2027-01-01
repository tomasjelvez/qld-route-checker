import { createHash } from "node:crypto";
import type pg from "pg";
import type { RestrictionRow, WayRow } from "./osm.ts";
import type { StructureRow } from "./tmr.ts";

export type SnapshotInput = {
  source: string;
  sourceUrl: string;
  licence: string;
  fetchedAt: Date;
  request?: string;
};

export type LoadBundle = {
  structures: SnapshotInput & { rows: StructureRow[] };
  restrictions: SnapshotInput & { rows: RestrictionRow[] };
  wayContext: SnapshotInput & { rows: WayRow[] };
  bridges: SnapshotInput & { rows: WayRow[] };
};

// How many previous snapshots per source to keep after a successful load (for rollback).
const KEEP_PREVIOUS = 1;

const checksum = (rows: unknown[]) => createHash("sha256").update(JSON.stringify(rows)).digest("hex");

// GeoJSON in WGS84 -> EPSG:7856.
const GEOM = "ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(r.geojson), 4326), 7856)";

async function insertSnapshot(
  client: pg.PoolClient,
  s: SnapshotInput,
  count: number,
  sum: string,
  runId: number,
) {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO data_snapshot (source, source_url, licence, fetched_at, record_count, checksum, request, ingest_run_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [s.source, s.sourceUrl, s.licence, s.fetchedAt, count, sum, s.request ?? null, runId],
  );
  return rows[0]!.id;
}

async function insertRows(
  client: pg.PoolClient,
  sql: string,
  snapshotId: string,
  rows: unknown[],
): Promise<number> {
  let inserted = 0;
  // Batches keep each parameter payload a reasonable size.
  for (let i = 0; i < rows.length; i += 1000) {
    const res = await client.query(sql, [snapshotId, JSON.stringify(rows.slice(i, i + 1000))]);
    inserted += res.rowCount ?? 0;
  }
  return inserted;
}

const STRUCTURE_SQL = `
  INSERT INTO structure (snapshot_id, source_layer, source_object_id, structure_id, name, type, manager,
                         clearance_mm, clearance_date, on_roads, over_roads, record_url, raw, geom)
  SELECT $1, r.source_layer, r.source_object_id, r.structure_id, r.name, r.type, r.manager,
         r.clearance_mm, r.clearance_date, r.on_roads, r.over_roads, r.record_url, r.raw, ${GEOM}
  FROM jsonb_to_recordset($2::jsonb) AS r(
    source_layer smallint, source_object_id bigint, structure_id text, name text, type text, manager text,
    clearance_mm integer, clearance_date timestamptz, on_roads text, over_roads text, record_url text,
    raw jsonb, geojson text)`;

const RESTRICTION_SQL = `
  INSERT INTO osm_restriction (snapshot_id, osm_type, osm_id, kind, raw_value, parse_status, value_mm, value_kg,
                               road_name, geom)
  SELECT $1, r.osm_type, r.osm_id, r.kind, r.raw_value, r.parse_status, r.value_mm, r.value_kg, r.road_name, ${GEOM}
  FROM jsonb_to_recordset($2::jsonb) AS r(
    osm_type text, osm_id bigint, kind text, raw_value text, parse_status text, value_mm integer,
    value_kg integer, road_name text, geojson text)`;

const waySql = (table: "osm_way_context" | "osm_bridge") => `
  INSERT INTO ${table} (snapshot_id, osm_id, tags, geom)
  SELECT $1, r.osm_id, r.tags, ${GEOM}
  FROM jsonb_to_recordset($2::jsonb) AS r(osm_id bigint, tags jsonb, geojson text)`;

export type LoadResult = Record<string, { snapshotId: string; loaded: number }>;

// Loads every source as a new snapshot and activates them together, in one transaction.
// Any failure rolls everything back, so the previously active data stays untouched.
export async function loadBundle(pool: pg.Pool, bundle: LoadBundle, runId: number): Promise<LoadResult> {
  const client = await pool.connect();
  const parts = [
    { input: bundle.structures, sql: STRUCTURE_SQL },
    { input: bundle.restrictions, sql: RESTRICTION_SQL },
    { input: bundle.wayContext, sql: waySql("osm_way_context") },
    { input: bundle.bridges, sql: waySql("osm_bridge") },
  ];
  try {
    await client.query("BEGIN");
    const result: LoadResult = {};
    for (const { input, sql } of parts) {
      const id = await insertSnapshot(client, input, input.rows.length, checksum(input.rows), runId);
      const loaded = await insertRows(client, sql, id, input.rows);
      if (loaded !== input.rows.length) {
        throw new Error(`${input.source}: inserted ${loaded} of ${input.rows.length} rows`);
      }
      result[input.source] = { snapshotId: id, loaded };
    }
    for (const [source, { snapshotId }] of Object.entries(result)) {
      await client.query("UPDATE data_snapshot SET is_active = false WHERE source = $1 AND is_active", [
        source,
      ]);
      await client.query("UPDATE data_snapshot SET is_active = true WHERE id = $1", [snapshotId]);
      await client.query(
        `DELETE FROM data_snapshot WHERE source = $1 AND NOT is_active AND id NOT IN (
           SELECT id FROM data_snapshot WHERE source = $1 AND NOT is_active ORDER BY id DESC LIMIT $2)`,
        [source, KEEP_PREVIOUS],
      );
    }
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
