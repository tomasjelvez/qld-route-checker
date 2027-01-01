import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "@/db/migrate.ts";
import { SEVERITY } from "@/domain/status.ts";
import { runIngest } from "@/ingest/run.ts";
import { checkRoute, type CheckResult, type Vehicle } from "@/matching/check.ts";
import { CheckError } from "@/matching/errors.ts";
import { createEmptyDatabase } from "../helpers/database.ts";
import { fakeFetch, realSamples } from "../helpers/fake-services.ts";
import { savedRoute } from "../helpers/routes.ts";

const truck: Vehicle = { heightM: 4.3, widthM: 2.5, lengthM: 26, massT: 60 };

type ReferenceCase = {
  id: string;
  routeId: string;
  vehicleHeightM: number;
  structure:
    | { source: "tmr"; layer: number; objectid: number; name: string }
    | { source: "osm"; osmWays: number[]; name: string };
  expected: { relation: string; status: string };
};
const cases = JSON.parse(readFileSync("data/phase0/reference-cases.json", "utf8")) as ReferenceCase[];

const recordIdOf = (c: ReferenceCase) =>
  c.structure.source === "tmr"
    ? `tmr:${c.structure.layer}:${c.structure.objectid}`
    : `osm:way/${c.structure.osmWays[0]}`;

// The finding or excluded entry that contains a given source record.
function locate(result: CheckResult, recordId: string) {
  for (const f of result.findings) {
    const s = f.sources.find((x) => x.recordId === recordId);
    if (s) return { status: f.status as string, relation: s.relation, entry: f };
  }
  for (const e of result.excluded) {
    const s = e.sources.find((x) => x.recordId === recordId);
    if (s) return { status: "excluded", relation: s.relation, entry: e };
  }
  return undefined;
}

describe("checkRoute with real data", () => {
  let db: Awaited<ReturnType<typeof createEmptyDatabase>>;

  beforeAll(async () => {
    db = await createEmptyDatabase();
    await migrate(db.pool);
    await runIngest(db.pool, {
      http: { fetch: fakeFetch(realSamples()).fetch, retryDelayMs: 0 },
      overpassPauseMs: 0,
    });
  });
  afterAll(async () => db.drop());

  describe("reference cases (data/phase0/reference-cases.json)", () => {
    it.each(cases.map((c) => [c.id, c.structure.name, c] as const))("%s %s", async (_id, _name, c) => {
      const result = await checkRoute(db.pool, {
        coordinates: savedRoute(c.routeId),
        vehicle: { ...truck, heightM: c.vehicleHeightM },
      });
      const found = locate(result, recordIdOf(c));
      expect(found, `${recordIdOf(c)} not found on ${c.routeId}`).toBeDefined();
      expect(found!.relation).toBe(c.expected.relation);
      expect(found!.status).toBe(c.expected.status);
    });

    it("has no false negatives: every expected conflict or review is at least that severe", async () => {
      for (const c of cases.filter(
        (x) => x.expected.status === "conflict" || x.expected.status === "review",
      )) {
        const result = await checkRoute(db.pool, { coordinates: savedRoute(c.routeId), vehicle: truck });
        const found = locate(result, recordIdOf(c))!;
        expect(found.status).not.toBe("excluded");
        expect(SEVERITY[found.status as keyof typeof SEVERITY]).toBeLessThanOrEqual(
          SEVERITY[c.expected.status as keyof typeof SEVERITY],
        );
      }
    });
  });

  it("two structures in one segment are both shown and the segment takes the worst", async () => {
    const result = await checkRoute(db.pool, { coordinates: savedRoute("witton-auto"), vehicle: truck });
    // Two official structures (4.1 m and 4.2 m). OSM tags Witton Road maxheight=4.1 under both,
    // so both findings use 4.1 m, the more restrictive value.
    const witton = result.findings.filter((f) => /Witton Road/.test(f.structureName ?? ""));
    const official = witton.map((f) =>
      f.sources.filter((s) => s.kind === "tmr_structure").map((s) => s.recordId),
    );
    expect(official.sort()).toEqual([["tmr:21:477"], ["tmr:21:576"]]);
    expect(witton.every((f) => f.status === "conflict")).toBe(true);
    const seg = result.segments.find(
      (s) => s.fromM <= witton[0]!.distanceAlongRouteM && witton[0]!.distanceAlongRouteM < s.toM,
    )!;
    expect(witton.every((f) => f.distanceAlongRouteM >= seg.fromM && f.distanceAlongRouteM < seg.toM)).toBe(
      true,
    );
    expect(seg.status).toBe("conflict");
  });

  it("a route that passes the same structure twice shows both passes", async () => {
    const out = savedRoute("logan-pachwy-auto");
    const outAndBack = [...out, ...[...out].reverse().slice(1)];
    const result = await checkRoute(db.pool, { coordinates: outAndBack, vehicle: truck });
    const logan = result.findings.filter((f) => f.sources.some((s) => s.recordId === "tmr:21:61"));
    expect(logan).toHaveLength(2);
    expect(logan.every((f) => f.status === "conflict")).toBe(true);
    expect(Math.abs(logan[1]!.distanceAlongRouteM - logan[0]!.distanceAlongRouteM)).toBeGreaterThan(500);
  });

  it("finds the same structures, with the same relations, when the route is reversed", async () => {
    const forward = await checkRoute(db.pool, { coordinates: savedRoute("gc-port-truck"), vehicle: truck });
    const backward = await checkRoute(db.pool, {
      coordinates: [...savedRoute("gc-port-truck")].reverse(),
      vehicle: truck,
    });
    const key = (r: CheckResult) =>
      [...r.findings, ...r.excluded]
        .flatMap((f) => f.sources.map((s) => `${s.recordId}:${s.relation}`))
        .sort();
    expect(key(backward)).toEqual(key(forward));
  });

  // Regression: OSM limits used to attach to different structures depending on direction
  // (the Loganholme cycleway bridge had 3.6 m one way and no data the other).
  it.each([
    "logan-pachwy-auto",
    "logan-pachwy-truck",
    "gc-port-truck",
    "witton-auto",
    "airportlink-auto",
    "darra-warrender-truck",
  ])("%s reversed gives the same findings, statuses and limits", async (id) => {
    const summary = (r: CheckResult) =>
      [
        ...r.findings.map((f) => ({ f, status: f.status as string })),
        ...r.excluded.map((f) => ({ f, status: "excluded" })),
      ]
        .map(
          ({ f, status }) =>
            `${status} ${"limit" in f ? (f.limit?.value ?? "-") : "-"} ${f.sources
              .map((s) => s.recordId)
              .sort()
              .join(",")}`,
        )
        .sort();
    const forward = await checkRoute(db.pool, { coordinates: savedRoute(id), vehicle: truck });
    const backward = await checkRoute(db.pool, {
      coordinates: [...savedRoute(id)].reverse(),
      vehicle: truck,
    });
    expect(summary(backward)).toEqual(summary(forward));
  });

  it("a taller vehicle never gets a better result on a real route", async () => {
    const coordinates = savedRoute("gc-port-truck");
    let previous: CheckResult | undefined;
    for (const heightM of [3.0, 4.0, 4.3, 4.6, 5.0, 5.5, 6.0]) {
      const result = await checkRoute(db.pool, { coordinates, vehicle: { ...truck, heightM } });
      if (previous) {
        expect(SEVERITY[result.overallStatus]).toBeLessThanOrEqual(SEVERITY[previous.overallStatus]);
        for (const f of previous.findings.filter((x) => x.check === "height")) {
          const now = result.findings.find((x) => x.id === f.id);
          expect(now, f.id).toBeDefined();
          expect(SEVERITY[now!.status]).toBeLessThanOrEqual(SEVERITY[f.status]);
        }
      }
      previous = result;
    }
  });

  it("gives every finding a reason and a traceable source", async () => {
    for (const id of ["gc-port-truck", "logan-pachwy-auto", "darra-warrender-truck", "airportlink-auto"]) {
      const result = await checkRoute(db.pool, { coordinates: savedRoute(id), vehicle: truck });
      for (const f of [...result.findings, ...result.excluded]) {
        expect(f.reason.length, f.id).toBeGreaterThan(20);
        expect(f.source.url, f.id).toMatch(/^https:\/\//);
        expect(f.source.fetchedAt, f.id).toBeTruthy();
        expect(f.source.licence, f.id).toBeTruthy();
        expect(result.positions[f.id], f.id).toBeDefined();
      }
      expect(result.coverage).toEqual({
        height: "official_data_with_gaps",
        weight: "partial",
        width: "not_checked",
        length: "not_checked",
        legalAccess: "not_checked",
      });
    }
  });

  it("rejects a route that leaves the loaded area instead of checking part of it", async () => {
    const coordinates = [...savedRoute("logan-pachwy-auto"), [152.5, -27.6] as [number, number]];
    await expect(checkRoute(db.pool, { coordinates, vehicle: truck })).rejects.toMatchObject({
      code: "OUT_OF_AREA",
    });
  });

  it("uses the GiST index for the candidate search", async () => {
    const route = JSON.stringify({ type: "LineString", coordinates: savedRoute("gc-port-truck") });
    const plan = async () => {
      const { rows } = await db.pool.query(
        `EXPLAIN (ANALYZE, FORMAT JSON)
         SELECT s.id FROM structure s
         WHERE ST_DWithin(s.geom, ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON($1), 4326), 7856), 45)`,
        [route],
      );
      return JSON.stringify(rows[0]["QUERY PLAN"]);
    };
    expect(await plan()).toMatch(/structure_geom_gix/);
  });

  it("checks the Gold Coast - Port of Brisbane route in under 1 second, routing excluded", async () => {
    const coordinates = savedRoute("gc-port-truck");
    await checkRoute(db.pool, { coordinates, vehicle: truck }); // warm up
    const times: number[] = [];
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      await checkRoute(db.pool, { coordinates, vehicle: truck });
      times.push(performance.now() - t0);
    }
    console.log(`gc-port-truck check times (ms): ${times.map((t) => t.toFixed(0)).join(", ")}`);
    expect(Math.min(...times)).toBeLessThan(1000);
  });
});

describe("checkRoute without loaded data", () => {
  let db: Awaited<ReturnType<typeof createEmptyDatabase>>;
  beforeAll(async () => {
    db = await createEmptyDatabase();
    await migrate(db.pool);
  });
  afterAll(async () => db.drop());

  it("returns DATA_UNAVAILABLE, never a clean route", async () => {
    const error = await checkRoute(db.pool, {
      coordinates: savedRoute("logan-pachwy-auto"),
      vehicle: truck,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CheckError);
    expect(error).toMatchObject({ code: "DATA_UNAVAILABLE" });
  });
});
