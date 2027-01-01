import type pg from "pg";
import { DEMO_AREA } from "../domain/area.ts";
import type { SourceRef } from "../domain/findings.ts";
import { ATTRIBUTION, DEMO_NOTICE, NOTICES } from "../domain/wording.ts";
import { checkRoute, type CheckResult } from "../matching/check.ts";
import { CheckError } from "../matching/errors.ts";
import { findScenario } from "../routing/scenarios.ts";
import { RoutingError, type LonLat, type Profile, type RouteProvider } from "../routing/types.ts";
import { clientKeyFrom, hitRateLimit } from "./rate-limit.ts";
import {
  checkRequestSchema,
  MAX_BODY_BYTES,
  type ApiErrorCode,
  type CheckRequest,
  type CheckResponse,
} from "./schema.ts";

export type CheckHandlerDeps = {
  getPool: () => pg.Pool;
  providers: { valhalla: RouteProvider };
  rateLimitPerMinute?: number;
  log?: (message: string, error?: unknown) => void;
};

const HTTP_STATUS: Record<ApiErrorCode, number> = {
  INVALID_INPUT: 400,
  OUT_OF_AREA: 422,
  ROUTE_NOT_FOUND: 422,
  ROUTING_UNAVAILABLE: 503,
  DATA_UNAVAILABLE: 503,
  RATE_LIMITED: 429,
};

export function errorResponse(code: ApiErrorCode, message: string, status = HTTP_STATUS[code]): Response {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store" } });
}

const inArea = ([lon, lat]: LonLat) =>
  lon >= DEMO_AREA.west && lon <= DEMO_AREA.east && lat >= DEMO_AREA.south && lat <= DEMO_AREA.north;

type ResolvedRoute = {
  coordinates: LonLat[];
  provider: "valhalla" | "geojson" | "saved";
  profile: Profile | null;
  cached: boolean;
  savedAt: string | null;
  scenarioId: string | null;
};

// Reads at most MAX_BODY_BYTES; larger bodies are rejected without buffering them fully.
async function readBody(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

// Public shape of a source: "dataset" is called "name" (plan section 7.4).
function publicSource<T extends SourceRef>({ dataset, ...rest }: T) {
  return { name: dataset, ...rest };
}

function toResponse(route: ResolvedRoute, result: CheckResult): CheckResponse {
  const position = (id: string) => result.positions[id]!;
  return {
    overallStatus: result.overallStatus,
    summary: result.summary,
    route: {
      provider: route.provider,
      profile: route.profile,
      distanceM: result.routeLengthM,
      geometry: { type: "LineString", coordinates: route.coordinates },
      cached: route.cached,
      savedAt: route.savedAt,
      scenarioId: route.scenarioId,
    },
    segments: result.segments.map((s, i) => ({
      ...s,
      geometry: { type: "LineString", coordinates: result.segmentCoordinates[i]! },
    })),
    findings: result.findings.map((f) => ({
      ...f,
      source: publicSource(f.source),
      sources: f.sources.map(publicSource),
      position: position(f.id),
    })),
    excluded: result.excluded.map((e) => ({
      ...e,
      source: publicSource(e.source),
      sources: e.sources.map(publicSource),
      position: position(e.id),
    })),
    coverage: result.coverage,
    notices: [...NOTICES],
    disclaimer: DEMO_NOTICE,
    attribution: [...ATTRIBUTION],
    dataFetchedAt: result.dataFetchedAt,
  };
}

export type CheckOutcome =
  { ok: true; body: CheckResponse } | { ok: false; code: ApiErrorCode; message: string };

const DATA_UNAVAILABLE_MESSAGE =
  "The reference data is not available right now, so the route cannot be checked.";

// Resolves the route and checks it. Shared by the API handler and the page's first render.
export async function runCheck(
  pool: pg.Pool,
  providers: { valhalla: RouteProvider },
  request: CheckRequest,
  log: (message: string, error?: unknown) => void = (m, e) => console.error(m, e),
): Promise<CheckOutcome> {
  const { route: r, vehicle } = request;
  try {
    let route: ResolvedRoute;
    if (r.type === "scenario") {
      const s = findScenario(r.id);
      if (!s) return { ok: false, code: "INVALID_INPUT", message: `Unknown scenario '${r.id}'.` };
      route = {
        coordinates: s.coordinates,
        provider: "saved",
        profile: s.profile,
        cached: false,
        savedAt: s.savedAt,
        scenarioId: s.id,
      };
    } else if (r.type === "geojson") {
      route = {
        coordinates: r.geometry.coordinates,
        provider: "geojson",
        profile: null,
        cached: false,
        savedAt: null,
        scenarioId: null,
      };
    } else {
      if (!inArea(r.origin) || !inArea(r.destination)) {
        return {
          ok: false,
          code: "OUT_OF_AREA",
          message: "Origin and destination must be inside the area with loaded data.",
        };
      }
      const p = await providers.valhalla.route({
        origin: r.origin,
        destination: r.destination,
        profile: r.profile,
        vehicle,
      });
      route = {
        coordinates: p.coordinates,
        provider: "valhalla",
        profile: r.profile,
        cached: p.cached,
        savedAt: null,
        scenarioId: null,
      };
    }
    const result = await checkRoute(pool, { coordinates: route.coordinates, vehicle });
    return { ok: true, body: toResponse(route, result) };
  } catch (err) {
    if (err instanceof RoutingError || err instanceof CheckError)
      return { ok: false, code: err.code, message: err.message };
    // Anything else (database errors included) must never look like a clean route.
    log("check: unexpected error", err);
    return { ok: false, code: "DATA_UNAVAILABLE", message: DATA_UNAVAILABLE_MESSAGE };
  }
}

export function createCheckHandler(deps: CheckHandlerDeps) {
  const { getPool, providers, rateLimitPerMinute = 30, log = (m, e) => console.error(m, e) } = deps;

  return async function POST(request: Request): Promise<Response> {
    let pool: pg.Pool;
    try {
      pool = getPool();
      if (!(await hitRateLimit(pool, clientKeyFrom(request.headers), rateLimitPerMinute))) {
        return errorResponse("RATE_LIMITED", "Too many requests. Wait a minute and try again.");
      }
    } catch (err) {
      log("check: database unavailable", err);
      return errorResponse("DATA_UNAVAILABLE", DATA_UNAVAILABLE_MESSAGE);
    }

    const text = await readBody(request);
    if (text === null) return errorResponse("INVALID_INPUT", "The request is larger than 1 MB.", 413);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return errorResponse("INVALID_INPUT", "The request body is not valid JSON.");
    }
    const parsed = checkRequestSchema.safeParse(json);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      const where = issue.path.join(".");
      return errorResponse("INVALID_INPUT", `${where ? `${where}: ` : ""}${issue.message}`);
    }
    const outcome = await runCheck(pool, providers, parsed.data, log);
    return outcome.ok
      ? Response.json(outcome.body, { headers: { "Cache-Control": "no-store" } })
      : errorResponse(outcome.code, outcome.message);
  };
}
