import { readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCheckHandler } from "@/api/check-handler.ts";
import { checkResponseSchema, errorResponseSchema, ERROR_CODES, type CheckResponse } from "@/api/schema.ts";
import { migrate } from "@/db/migrate.ts";
import { createPool } from "@/db/pool.ts";
import { DEMO_NOTICE } from "@/domain/wording.ts";
import { runIngest } from "@/ingest/run.ts";
import { SCENARIOS } from "@/routing/scenarios.ts";
import { ValhallaProvider } from "@/routing/valhalla.ts";
import { createEmptyDatabase } from "../helpers/database.ts";
import { fakeFetch, realSamples } from "../helpers/fake-services.ts";
import { savedRoute } from "../helpers/routes.ts";

const vehicle = { heightM: 4.3, widthM: 2.5, lengthM: 26, massT: 60 };
const loganCar = readFileSync("data/phase0/samples/valhalla-logan-pachwy-auto.json", "utf8");
const loganPoints = {
  type: "points",
  origin: [153.19829, -27.69615],
  destination: [153.19103, -27.69388],
  profile: "car",
};

let ip = 0;
const post = (
  handler: (r: Request) => Promise<Response>,
  body: unknown,
  headers: Record<string, string> = {},
) =>
  handler(
    new Request("http://localhost/api/check", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `203.0.113.${(ip++ % 250) + 1}`,
        ...headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

async function expectError(res: Response, code: (typeof ERROR_CODES)[number], status: number) {
  expect(res.status).toBe(status);
  const body = errorResponseSchema.parse(await res.json());
  expect(body.error.code).toBe(code);
  expect(body.error.message).not.toMatch(/ECONNREFUSED|stack|at \w+ \(|password|SELECT|postgres:\/\//i);
  return body;
}

describe("POST /api/check", () => {
  let db: Awaited<ReturnType<typeof createEmptyDatabase>>;
  let valhallaUp = true;
  let valhallaCalls = 0;
  let handler: (r: Request) => Promise<Response>;

  beforeAll(async () => {
    db = await createEmptyDatabase();
    await migrate(db.pool);
    await runIngest(db.pool, {
      http: { fetch: fakeFetch(realSamples()).fetch, retryDelayMs: 0 },
      overpassPauseMs: 0,
    });
    const valhalla = new ValhallaProvider({
      pool: db.pool,
      url: "https://valhalla.invalid/route",
      minIntervalMs: 0,
      fetch: async () => {
        valhallaCalls++;
        if (!valhallaUp) throw new TypeError("fetch failed");
        return new Response(loganCar);
      },
    });
    handler = createCheckHandler({ getPool: () => db.pool, providers: { valhalla }, log: () => undefined });
  });
  afterAll(async () => db.drop());

  it("checks a route from two points, and the response matches the contract", async () => {
    const res = await post(handler, { route: loganPoints, vehicle });
    expect(res.status).toBe(200);
    const body = checkResponseSchema.parse(await res.json());
    expect(body.route.provider).toBe("valhalla");
    expect(body.overallStatus).toBe("conflict");
    expect(body.findings.some((f) => f.sources.some((s) => s.recordId === "tmr:21:61"))).toBe(true);
  });

  it("always includes coverage, the disclaimer, notices and attribution", async () => {
    for (const route of [loganPoints, { type: "scenario", id: "gold-coast-port-truck" }]) {
      const body = (await (await post(handler, { route, vehicle })).json()) as CheckResponse;
      expect(body.disclaimer).toBe(DEMO_NOTICE);
      expect(body.coverage).toMatchObject({
        width: "not_checked",
        length: "not_checked",
        legalAccess: "not_checked",
      });
      expect(body.notices).toContain("Weight limits: partial coverage");
      expect(body.attribution.length).toBeGreaterThan(0);
    }
  });

  it("gives the same findings for the same geometry from Valhalla and from GeoJSON", async () => {
    const fromValhalla = (await (
      await post(handler, { route: loganPoints, vehicle })
    ).json()) as CheckResponse;
    const geojson = { type: "geojson", geometry: fromValhalla.route.geometry };
    const fromGeojson = (await (await post(handler, { route: geojson, vehicle })).json()) as CheckResponse;
    expect(fromGeojson.route.provider).toBe("geojson");
    expect(fromGeojson.findings).toEqual(fromValhalla.findings);
    expect(fromGeojson.excluded).toEqual(fromValhalla.excluded);
    expect(fromGeojson.segments).toEqual(fromValhalla.segments);
  });

  describe("with Valhalla down", () => {
    beforeAll(() => {
      valhallaUp = false;
    });
    afterAll(() => {
      valhallaUp = true;
    });

    it("still checks every saved scenario, without calling Valhalla, and shows when it was saved", async () => {
      const before = valhallaCalls;
      for (const s of SCENARIOS) {
        const res = await post(handler, { route: { type: "scenario", id: s.id }, vehicle });
        expect(res.status, s.id).toBe(200);
        const body = checkResponseSchema.parse(await res.json());
        expect(body.route).toMatchObject({ provider: "saved", scenarioId: s.id, savedAt: s.savedAt });
      }
      expect(valhallaCalls).toBe(before);
    });

    it("still checks an uploaded GeoJSON route", async () => {
      const geojson = {
        type: "geojson",
        geometry: { type: "LineString", coordinates: savedRoute("witton-auto") },
      };
      const res = await post(handler, { route: geojson, vehicle });
      expect(res.status).toBe(200);
      expect(checkResponseSchema.parse(await res.json()).overallStatus).toBe("conflict");
    });

    it("explains that routing is unavailable for a new route (unless it is cached)", async () => {
      const uncached = { ...loganPoints, destination: [153.2, -27.69] };
      await expectError(await post(handler, { route: uncached, vehicle }), "ROUTING_UNAVAILABLE", 503);
    });
  });

  it("returns OUT_OF_AREA for a route that leaves the loaded area", async () => {
    const coordinates = [...savedRoute("logan-pachwy-auto"), [152.5, -27.6]];
    await expectError(
      await post(handler, {
        route: { type: "geojson", geometry: { type: "LineString", coordinates } },
        vehicle,
      }),
      "OUT_OF_AREA",
      422,
    );
    await expectError(
      await post(handler, { route: { ...loganPoints, destination: [151.2, -33.87] }, vehicle }),
      "OUT_OF_AREA",
      422,
    );
  });

  it("returns ROUTE_NOT_FOUND when the routing engine finds no path", async () => {
    const noPath = new ValhallaProvider({
      pool: db.pool,
      url: "https://valhalla.invalid/route",
      minIntervalMs: 0,
      fetch: async () => Response.json({ error_code: 442 }, { status: 400 }),
    });
    const h = createCheckHandler({
      getPool: () => db.pool,
      providers: { valhalla: noPath },
      log: () => undefined,
    });
    await expectError(
      await post(h, { route: { ...loganPoints, origin: [153.3, -27.9] }, vehicle }),
      "ROUTE_NOT_FOUND",
      422,
    );
  });

  it.each([
    ["invalid JSON", "{not json"],
    ["a missing vehicle", { route: loganPoints }],
    ["a negative height", { route: loganPoints, vehicle: { ...vehicle, heightM: -4 } }],
    ["an unknown scenario", { route: { type: "scenario", id: "nope" }, vehicle }],
  ])("returns INVALID_INPUT for %s", async (_name, body) => {
    await expectError(await post(handler, body), "INVALID_INPUT", 400);
  });

  it("rejects a body larger than 1 MB", async () => {
    const big = JSON.stringify({ route: loganPoints, vehicle, padding: "x".repeat(1_000_001) });
    await expectError(await post(handler, big), "INVALID_INPUT", 413);
  });

  it("rejects a GeoJSON route with more than 20,000 points", async () => {
    const coordinates = Array.from({ length: 20_001 }, (_, i) => [153 + i * 1e-6, -27.5]);
    const body = await expectError(
      await post(handler, {
        route: { type: "geojson", geometry: { type: "LineString", coordinates } },
        vehicle,
      }),
      "INVALID_INPUT",
      400,
    );
    expect(body.error.message).toMatch(/route\.geometry\.coordinates/);
  });

  it("limits requests per client", async () => {
    const h = createCheckHandler({
      getPool: () => db.pool,
      providers: { valhalla: new ValhallaProvider({ pool: db.pool }) },
      rateLimitPerMinute: 2,
      log: () => undefined,
    });
    const headers = { "x-forwarded-for": "198.51.100.7" };
    const scenario = { route: { type: "scenario", id: "logan-river-car" }, vehicle };
    expect((await post(h, scenario, headers)).status).toBe(200);
    expect((await post(h, scenario, headers)).status).toBe(200);
    await expectError(await post(h, scenario, headers), "RATE_LIMITED", 429);
    expect((await post(h, scenario, { "x-forwarded-for": "198.51.100.8" })).status).toBe(200);
  });

  it("returns DATA_UNAVAILABLE, never a clean route, when the database is down", async () => {
    const down: pg.Pool = createPool("postgres://qrc:secret-password@127.0.0.1:1/qrc");
    try {
      const h = createCheckHandler({
        getPool: () => down,
        providers: { valhalla: new ValhallaProvider({ pool: down }) },
        log: () => undefined,
      });
      const body = await expectError(
        await post(h, { route: { type: "scenario", id: "logan-river-car" }, vehicle }),
        "DATA_UNAVAILABLE",
        503,
      );
      expect(JSON.stringify(body)).not.toMatch(/secret-password|127\.0\.0\.1/);
    } finally {
      await down.end();
    }
  });

  it("returns DATA_UNAVAILABLE when no data has been loaded", async () => {
    const empty = await createEmptyDatabase();
    try {
      await migrate(empty.pool);
      const h = createCheckHandler({
        getPool: () => empty.pool,
        providers: { valhalla: new ValhallaProvider({ pool: empty.pool }) },
        log: () => undefined,
      });
      await expectError(
        await post(h, { route: { type: "scenario", id: "logan-river-car" }, vehicle }),
        "DATA_UNAVAILABLE",
        503,
      );
    } finally {
      await empty.drop();
    }
  });

  it("never describes a route as safe, legal, approved, compliant or verified", async () => {
    for (const s of SCENARIOS) {
      const body = (await (
        await post(handler, { route: { type: "scenario", id: s.id }, vehicle })
      ).json()) as CheckResponse;
      const texts = [...body.findings, ...body.excluded].flatMap((f) => [
        f.reason,
        ...f.sources.map((x) => x.reason),
      ]);
      for (const t of texts) expect(t).not.toMatch(/\b(safe|legal|approved|compliant|verified)\b/i);
    }
  });
});
