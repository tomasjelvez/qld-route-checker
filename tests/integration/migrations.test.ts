import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { migrate, loadMigrations } from "@/db/migrate.ts";
import { createEmptyDatabase } from "../helpers/database.ts";

describe("migrations", () => {
  let db: Awaited<ReturnType<typeof createEmptyDatabase>>;
  let pool: pg.Pool;

  beforeAll(async () => {
    db = await createEmptyDatabase();
    pool = db.pool;
  });
  afterAll(async () => db.drop());

  it("apply every migration on an empty database", async () => {
    const all = (await loadMigrations()).map((m) => m.version);
    expect(all.length).toBeGreaterThan(0);
    expect(await migrate(pool)).toEqual(all);

    const { rows: ext } = await pool.query("SELECT extname FROM pg_extension WHERE extname = 'postgis'");
    expect(ext).toHaveLength(1);

    const { rows: tables } = await pool.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name",
    );
    expect(tables.map((t) => t.table_name)).toEqual(
      expect.arrayContaining([
        "data_snapshot",
        "structure",
        "osm_restriction",
        "osm_way_context",
        "osm_bridge",
        "route_cache",
        "provider_rate_limit",
        "schema_migrations",
      ]),
    );
  });

  it("can run a second time without changing anything", async () => {
    const before = await pool.query(
      "SELECT version, checksum, applied_at FROM schema_migrations ORDER BY version",
    );
    expect(await migrate(pool)).toEqual([]);
    const after = await pool.query(
      "SELECT version, checksum, applied_at FROM schema_migrations ORDER BY version",
    );
    expect(after.rows).toEqual(before.rows);
  });

  it("creates GiST indexes on every geometry column", async () => {
    const { rows } = await pool.query<{ table_name: string; indexed: boolean }>(`
      SELECT c.f_table_name AS table_name,
             EXISTS (
               SELECT 1 FROM pg_indexes i
               WHERE i.tablename = c.f_table_name AND i.indexdef ILIKE '%USING gist (' || c.f_geometry_column || ')%'
             ) AS indexed
      FROM geometry_columns c WHERE c.f_table_schema = 'public'`);
    expect(rows.length).toBeGreaterThanOrEqual(4);
    for (const r of rows) expect(r.indexed, r.table_name).toBe(true);
  });

  it("stores geometries in EPSG:7856", async () => {
    const { rows } = await pool.query<{ srid: number }>(
      "SELECT DISTINCT srid FROM geometry_columns WHERE f_table_schema = 'public'",
    );
    expect(rows).toEqual([{ srid: 7856 }]);
  });

  it("rejects a zero clearance so it can never become a valid limit", async () => {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO data_snapshot (source, source_url, licence, fetched_at, record_count, checksum)
       VALUES ('synthetic', 'https://example.invalid', 'none', now(), 0, 'x') RETURNING id`,
    );
    await expect(
      pool.query(
        `INSERT INTO structure (snapshot_id, source_layer, source_object_id, structure_id, clearance_mm, record_url, raw, geom)
         VALUES ($1, 21, 1, 'synthetic-1', 0, 'https://example.invalid/synthetic', '{}',
                 ST_GeomFromText('LINESTRING(500000 6960000, 500010 6960000)', 7856))`,
        [rows[0]!.id],
      ),
    ).rejects.toThrow(/violates check constraint "structure_clearance_mm_check"/);
  });
});
