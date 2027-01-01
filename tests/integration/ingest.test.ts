import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "@/db/migrate.ts";
import { runIngest, type IngestOptions } from "@/ingest/run.ts";
import { verifyReferenceCases } from "@/ingest/verify.ts";
import { createEmptyDatabase } from "../helpers/database.ts";
import { fakeFetch, realSamples, syntheticTmrFeatures, type FakeOptions } from "../helpers/fake-services.ts";

const options = (fake: FakeOptions): IngestOptions => ({
  http: { fetch: fakeFetch(fake).fetch, retryDelayMs: 0 },
  overpassPauseMs: 0,
});

describe("ingest", () => {
  let db: Awaited<ReturnType<typeof createEmptyDatabase>>;

  beforeEach(async () => {
    db = await createEmptyDatabase();
    await migrate(db.pool);
  });
  afterEach(async () => db.drop());

  const activeCounts = async () => {
    const { rows } = await db.pool.query<{ source_layer: number; n: number }>(`
      SELECT s.source_layer, count(*)::int AS n FROM structure s
      JOIN data_snapshot d ON d.id = s.snapshot_id AND d.is_active
      GROUP BY s.source_layer ORDER BY s.source_layer`);
    return Object.fromEntries(rows.map((r) => [r.source_layer, r.n]));
  };

  it("loads the real samples: every layer matches the service count and every record is traceable", async () => {
    const report = await runIngest(db.pool, options(realSamples()));
    expect(report.status).toBe("succeeded");
    expect(report.tmr.map((t) => [t.layer, t.serviceCount, t.loaded, t.rejected.length])).toEqual([
      [21, 29, 29, 0],
      [22, 166, 166, 0],
      [23, 145, 145, 0],
      [24, 29, 29, 0],
    ]);
    expect(await activeCounts()).toEqual({ 21: 29, 22: 166, 23: 145, 24: 29 });

    const { rows: untraceable } = await db.pool.query(`
      SELECT s.id FROM structure s JOIN data_snapshot d ON d.id = s.snapshot_id
      WHERE s.record_url IS NULL OR s.record_url = '' OR d.source_url = '' OR d.fetched_at IS NULL
         OR d.licence = '' OR s.raw IS NULL`);
    expect(untraceable).toEqual([]);

    // Layer 24 has no clearance values: they stay null, never zero or a guess.
    const { rows: l24 } = await db.pool.query(
      "SELECT count(*)::int AS n, count(clearance_mm)::int AS with_value FROM structure WHERE source_layer = 24",
    );
    expect(l24[0]).toEqual({ n: 29, with_value: 0 });

    const refs = await verifyReferenceCases(db.pool);
    expect(refs.filter((r) => !r.present)).toEqual([]);
    expect(refs).toHaveLength(12);

    const { rows: run } = await db.pool.query("SELECT status, report FROM ingest_run WHERE id = $1", [
      report.runId,
    ]);
    expect(run[0].status).toBe("succeeded");
    expect(run[0].report.tmr).toHaveLength(4);
  });

  it("does not lose a page with more than 2,000 records, even when the server caps pages lower", async () => {
    const synthetic = syntheticTmrFeatures(4_500);
    const fake = { ...realSamples(), tmr: { 21: synthetic, 22: [], 23: [], 24: [] }, pageCap: 1_000 };
    const report = await runIngest(db.pool, options(fake));
    expect(report.tmr[0]).toMatchObject({ layer: 21, serviceCount: 4_500, downloaded: 4_500, loaded: 4_500 });
    const { rows } = await db.pool.query(
      "SELECT count(*)::int AS n, count(DISTINCT source_object_id)::int AS distinct_ids FROM structure",
    );
    expect(rows[0]).toEqual({ n: 4_500, distinct_ids: 4_500 });
  });

  it("keeps the previous active version intact when a download fails half way", async () => {
    await runIngest(db.pool, options(realSamples()));
    const before = await db.pool.query(
      "SELECT id, source, record_count FROM data_snapshot WHERE is_active ORDER BY id",
    );

    // TMR downloads succeed this time, then the last Overpass query keeps failing.
    const failing = {
      ...realSamples(),
      fail: (_url: string, body: string) =>
        body.includes("[bridge]") ? new Response("busy", { status: 504 }) : undefined,
    };
    await expect(runIngest(db.pool, options(failing))).rejects.toThrow(/HTTP 504/);

    const after = await db.pool.query(
      "SELECT id, source, record_count FROM data_snapshot WHERE is_active ORDER BY id",
    );
    expect(after.rows).toEqual(before.rows);
    expect(await activeCounts()).toEqual({ 21: 29, 22: 166, 23: 145, 24: 29 });
    const { rows: runs } = await db.pool.query("SELECT status, error FROM ingest_run ORDER BY id");
    expect(runs.map((r) => r.status)).toEqual(["succeeded", "failed"]);
    expect(runs[1].error).toMatch(/HTTP 504/);
  });

  it("keeps the previous version when the service count does not match what it returns", async () => {
    await runIngest(db.pool, options(realSamples()));
    const broken = { ...realSamples(), reportedCount: { 23: 146 } };
    await expect(runIngest(db.pool, options(broken))).rejects.toThrow(
      /layer 23: downloaded 145 records but the service count is 146/,
    );
    expect(await activeCounts()).toEqual({ 21: 29, 22: 166, 23: 145, 24: 29 });
  });

  it("loading twice does not duplicate active records and keeps one previous version", async () => {
    await runIngest(db.pool, options(realSamples()));
    await runIngest(db.pool, options(realSamples()));
    expect(await activeCounts()).toEqual({ 21: 29, 22: 166, 23: 145, 24: 29 });
    const { rows } = await db.pool.query<{ source: string; active: number; total: number }>(`
      SELECT source, count(*) FILTER (WHERE is_active)::int AS active, count(*)::int AS total
      FROM data_snapshot GROUP BY source ORDER BY source`);
    for (const r of rows) expect(r, r.source).toMatchObject({ active: 1, total: 2 });
  });

  it("reports a rejected record with its reasons and raw data instead of dropping it", async () => {
    const samples = realSamples();
    const synthetic_bad = structuredClone(samples.tmr[22]![0]) as { properties: Record<string, unknown> };
    synthetic_bad.properties.vertical_clearance_m = "4.9m";
    synthetic_bad.properties.objectid = 9_999_999;
    samples.tmr[22] = [...samples.tmr[22]!, synthetic_bad];

    const report = await runIngest(db.pool, options(samples));
    const l22 = report.tmr.find((t) => t.layer === 22)!;
    expect(l22).toMatchObject({ serviceCount: 167, downloaded: 167, loaded: 166 });
    expect(l22.rejected).toHaveLength(1);
    expect(l22.rejected[0]).toMatchObject({ objectid: 9_999_999, raw: synthetic_bad });
    expect(l22.rejected[0]!.reasons.join(" ")).toMatch(/vertical_clearance_m/);

    const { rows } = await db.pool.query("SELECT report FROM ingest_run WHERE id = $1", [report.runId]);
    expect(rows[0].report.tmr[1].rejected[0].objectid).toBe(9_999_999);
  });

  it("puts known points in the right place after converting to EPSG:7856", async () => {
    await runIngest(db.pool, options(realSamples()));
    // On the zone 56 central meridian (153°E) the easting is exactly 500,000 m.
    const { rows: p } = await db.pool.query<{ x: number; y: number }>(
      "SELECT ST_X(g) AS x, ST_Y(g) AS y FROM (SELECT ST_Transform(ST_SetSRID(ST_MakePoint(153, -27.5), 4326), 7856) g) t",
    );
    expect(p[0]!.x).toBeCloseTo(500_000, 2);
    expect(p[0]!.y).toBeCloseTo(6_958_183.184, 1); // same value proj4 gives in Phase 0

    // TMR publishes each record's latitude/longitude separately from its line. After conversion
    // the two must still agree (Phase 0 measured at most 7 cm).
    const { rows } = await db.pool.query<{ max_m: number; logan: number }>(`
      SELECT max(ST_Distance(ST_Transform(ST_SetSRID(ST_MakePoint(
               (raw->'properties'->>'longitude')::float8, (raw->'properties'->>'latitude')::float8), 4326), 7856), geom)) AS max_m,
             max(ST_Distance(geom, ST_Transform(ST_SetSRID(ST_MakePoint(153.195055, -27.695782), 4326), 7856)))
               FILTER (WHERE source_object_id = 61) AS logan
      FROM structure`);
    expect(rows[0]!.max_m).toBeLessThan(0.1);
    expect(rows[0]!.logan).toBeLessThan(0.1);
  });
});
