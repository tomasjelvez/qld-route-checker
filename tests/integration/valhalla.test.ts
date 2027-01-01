import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "@/db/migrate.ts";
import { RoutingError, type PointsRequest } from "@/routing/types.ts";
import { ValhallaProvider, type ValhallaOptions } from "@/routing/valhalla.ts";
import { createEmptyDatabase } from "../helpers/database.ts";

// CI never calls the public Valhalla server: every response here is simulated or a saved real one.
const saved = readFileSync("data/phase0/samples/valhalla-logan-pachwy-auto.json", "utf8");
const request: PointsRequest = {
  origin: [153.19829, -27.69615],
  destination: [153.19103, -27.69388],
  profile: "car",
  vehicle: { heightM: 4.3, widthM: 2.5, lengthM: 26, massT: 60 },
};

describe("ValhallaProvider", () => {
  let db: Awaited<ReturnType<typeof createEmptyDatabase>>;
  beforeAll(async () => {
    db = await createEmptyDatabase();
    await migrate(db.pool);
  });
  beforeEach(async () => {
    await db.pool.query("DELETE FROM route_cache; DELETE FROM provider_rate_limit");
  });
  afterAll(async () => db.drop());

  type Fetch = NonNullable<ValhallaOptions["fetch"]>;
  const provider = (respond: Fetch, extra: Omit<ValhallaOptions, "pool"> = {}) =>
    new ValhallaProvider({
      pool: db.pool,
      url: "https://valhalla.invalid/route",
      fetch: respond,
      minIntervalMs: 0,
      ...extra,
    });
  const codeOf = async (p: Promise<unknown>) => {
    const e = await p.catch((err: unknown) => err);
    expect(e).toBeInstanceOf(RoutingError);
    return (e as RoutingError).code;
  };

  it("decodes a successful route with 6-decimal precision and caches it", async () => {
    let calls = 0;
    const p = provider(async () => {
      calls++;
      return new Response(saved, { status: 200 });
    });
    const first = await p.route(request);
    expect(first).toMatchObject({ provider: "valhalla", cached: false, distanceM: 2606 });
    expect(first.coordinates[0]![0]).toBeCloseTo(153.198, 2);
    expect(first.coordinates[0]![1]).toBeCloseTo(-27.696, 2);
    const second = await p.route(request);
    expect(second).toMatchObject({ cached: true, distanceM: 2606 });
    expect(second.coordinates).toEqual(first.coordinates);
    expect(calls).toBe(1);
  });

  it("sends truck dimensions in metres and tonnes, and an app-only User-Agent", async () => {
    let sent: { body: Record<string, unknown>; headers: Record<string, string> } | undefined;
    const p = provider(async (_url, init) => {
      sent = { body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> };
      return new Response(saved);
    });
    await p.route({ ...request, profile: "truck" });
    expect(sent!.body).toMatchObject({
      costing: "truck",
      costing_options: { truck: { height: 4.3, width: 2.5, length: 26, weight: 60 } },
    });
    expect(sent!.headers["User-Agent"]).toBe("qld-route-checker/0.1");
  });

  it("maps 'no path' to ROUTE_NOT_FOUND", async () => {
    const p = provider(async () =>
      Response.json({ error_code: 442, error: "No path could be found for input" }, { status: 400 }),
    );
    expect(await codeOf(p.route(request))).toBe("ROUTE_NOT_FOUND");
  });

  it.each([
    ["429", () => Response.json({ error: "Too Many Requests" }, { status: 429 })],
    ["500", () => new Response("Internal Server Error", { status: 500 })],
    ["invalid JSON", () => new Response("<html>oops</html>", { status: 200 })],
    ["unexpected shape", () => Response.json({ trip: { status: 0, legs: [] } })],
    [
      "other 400 error",
      () => Response.json({ error_code: 100, error: "Failed to parse json request" }, { status: 400 }),
    ],
  ])("maps %s to ROUTING_UNAVAILABLE without internal details", async (_name, respond) => {
    const p = provider(async () => respond());
    const e = (await p.route(request).catch((err: unknown) => err)) as RoutingError;
    expect(e.code).toBe("ROUTING_UNAVAILABLE");
    expect(e.message).not.toMatch(/valhalla\.invalid|parse|oops|500|429/i);
  });

  it("gives up after the timeout with ROUTING_UNAVAILABLE", async () => {
    const hang: Fetch = (_url, init) =>
      new Promise((_resolve, reject) =>
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
      );
    const started = Date.now();
    expect(await codeOf(provider(hang, { timeoutMs: 100 }).route(request))).toBe("ROUTING_UNAVAILABLE");
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("spaces requests at least 1 second apart across separate instances sharing the database", async () => {
    const times: number[] = [];
    const respond: Fetch = async () => {
      times.push(Date.now());
      return new Response(saved);
    };
    // Two providers stand in for two server instances.
    const a = provider(respond, { minIntervalMs: 1_000 });
    const b = provider(respond, { minIntervalMs: 1_000 });
    await Promise.all([
      a.route(request),
      b.route({ ...request, destination: [153.19, -27.694] }),
      a.route({ ...request, destination: [153.189, -27.694] }),
    ]);
    times.sort((x, y) => x - y);
    expect(times).toHaveLength(3);
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(950);
    expect(times[2]! - times[1]!).toBeGreaterThanOrEqual(950);
  });

  it("answers ROUTING_UNAVAILABLE when no slot frees up in time", async () => {
    await db.pool.query(
      "INSERT INTO provider_rate_limit (provider, last_request_at) VALUES ('valhalla', now() + interval '1 hour')",
    );
    expect(
      await codeOf(
        provider(async () => new Response(saved), { minIntervalMs: 1_000, maxWaitMs: 300 }).route(request),
      ),
    ).toBe("ROUTING_UNAVAILABLE");
  });
});
