import { createHash } from "node:crypto";
import type pg from "pg";
import { z } from "zod";
import { decodePolyline } from "./polyline.ts";
import { RoutingError, type PointsRequest, type ProviderRoute, type RouteProvider } from "./types.ts";

export const VALHALLA_PUBLIC_URL = "https://valhalla1.openstreetmap.de/route";
export const USER_AGENT = "qld-route-checker/0.1";

// Valhalla error codes that mean "there is no route", not "the service failed".
const NO_ROUTE_CODES = new Set([154, 170, 171, 440, 441, 442, 443]);

const responseSchema = z.object({
  trip: z.object({
    status: z.literal(0),
    units: z.literal("kilometers"),
    summary: z.object({ length: z.number().nonnegative() }),
    legs: z.array(z.object({ shape: z.string().min(1) })).min(1),
  }),
});

const errorSchema = z.object({ error_code: z.number().int() });

export type ValhallaOptions = {
  pool: pg.Pool;
  url?: string;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
  minIntervalMs?: number; // fair-use pacing shared by every server instance
  maxWaitMs?: number; // how long to wait for a free slot before giving up
  cacheTtlHours?: number;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class ValhallaProvider implements RouteProvider {
  readonly name = "valhalla";
  private readonly o: Required<ValhallaOptions>;

  constructor(options: ValhallaOptions) {
    this.o = {
      url: VALHALLA_PUBLIC_URL,
      fetch: (url, init) => fetch(url, init),
      timeoutMs: 10_000,
      minIntervalMs: 1_000,
      maxWaitMs: 3_000,
      cacheTtlHours: 24,
      ...options,
    };
  }

  requestBody(r: PointsRequest) {
    const costing = r.profile === "truck" ? "truck" : "auto";
    return {
      locations: [r.origin, r.destination].map(([lon, lat]) => ({ lon, lat })),
      costing,
      ...(costing === "truck"
        ? {
            costing_options: {
              // Valhalla: height, width and length in metres; weight in tonnes.
              truck: {
                height: r.vehicle.heightM,
                width: r.vehicle.widthM,
                length: r.vehicle.lengthM,
                weight: r.vehicle.massT,
              },
            },
          }
        : {}),
      directions_type: "none",
      directions_options: { units: "kilometers" },
    };
  }

  async route(request: PointsRequest): Promise<ProviderRoute> {
    const body = this.requestBody(request);
    const key = `valhalla:${createHash("sha256").update(JSON.stringify(body)).digest("hex")}`;

    const cached = await this.o.pool.query<{
      response: { coordinates: [number, number][]; distanceM: number };
    }>("SELECT response FROM route_cache WHERE key = $1 AND expires_at > now()", [key]);
    if (cached.rows[0]) {
      return { provider: this.name, ...cached.rows[0].response, cached: true };
    }

    await this.waitForSlot();
    let res: Response;
    try {
      res = await this.o.fetch(this.o.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": USER_AGENT },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.o.timeoutMs),
      });
    } catch {
      throw unavailable();
    }

    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw unavailable();
    }
    if (!res.ok) {
      const err = errorSchema.safeParse(json);
      if (res.status === 400 && err.success && NO_ROUTE_CODES.has(err.data.error_code)) {
        throw new RoutingError("ROUTE_NOT_FOUND", "No route could be found between these points.");
      }
      throw unavailable();
    }
    const parsed = responseSchema.safeParse(json);
    if (!parsed.success) throw unavailable();

    const coordinates = parsed.data.trip.legs.flatMap((leg, i) => {
      const c = decodePolyline(leg.shape);
      return i === 0 ? c : c.slice(1); // consecutive legs share their joining point
    });
    if (coordinates.length < 2) throw unavailable();
    const route = { coordinates, distanceM: Math.round(parsed.data.trip.summary.length * 1000) };

    await this.o.pool.query(
      `INSERT INTO route_cache (key, provider, response, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(hours => $4))
       ON CONFLICT (key) DO UPDATE SET response = EXCLUDED.response, created_at = now(), expires_at = EXCLUDED.expires_at`,
      [key, this.name, JSON.stringify(route), this.o.cacheTtlHours],
    );
    return { provider: this.name, ...route, cached: false };
  }

  // Claims the next request slot in the database, so the limit holds across server instances.
  private async waitForSlot(): Promise<void> {
    await this.o.pool.query(
      "INSERT INTO provider_rate_limit (provider) VALUES ($1) ON CONFLICT (provider) DO NOTHING",
      [this.name],
    );
    const deadline = Date.now() + this.o.maxWaitMs;
    for (;;) {
      const { rowCount } = await this.o.pool.query(
        `UPDATE provider_rate_limit SET last_request_at = clock_timestamp()
         WHERE provider = $1 AND last_request_at <= clock_timestamp() - make_interval(secs => $2)`,
        [this.name, this.o.minIntervalMs / 1000],
      );
      if (rowCount === 1) return;
      if (Date.now() >= deadline) {
        throw new RoutingError("ROUTING_UNAVAILABLE", "The routing service is busy. Try again in a moment.");
      }
      await sleep(Math.min(200, this.o.minIntervalMs));
    }
  }
}

function unavailable() {
  return new RoutingError(
    "ROUTING_UNAVAILABLE",
    "The routing service is not responding. Try a saved scenario or upload a GeoJSON route.",
  );
}
