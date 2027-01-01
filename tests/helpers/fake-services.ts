import { readFileSync } from "node:fs";
import path from "node:path";
import type { FetchLike } from "@/ingest/http.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const readJson = (p: string) => JSON.parse(readFileSync(path.join(ROOT, p), "utf8"));

// Real data saved in Phase 0 and in tests/fixtures.
export function realSamples() {
  const tmr: Record<number, unknown[]> = {};
  for (const layer of [21, 22, 23, 24])
    tmr[layer] = readJson(`data/phase0/samples/tmr-layer-${layer}.geojson`).features;
  return {
    tmr,
    restrictions: readJson("tests/fixtures/osm-restrictions-demo-area.json").elements as unknown[],
    context: readJson("data/phase0/samples/osm-structure-context.json").elements as unknown[],
    bridges: readJson("data/phase0/samples/osm-bridges-demo-area.json").elements as unknown[],
  };
}

export type FakeOptions = {
  tmr: Record<number, unknown[]>;
  restrictions: unknown[];
  context: unknown[];
  bridges: unknown[];
  // Largest page the fake server returns, like ArcGIS maxRecordCount.
  pageCap?: number;
  // Overrides the count the service reports for a layer.
  reportedCount?: Record<number, number>;
  // Return a response here to simulate a failure for a request.
  fail?: (url: string, body: string) => Response | undefined;
};

export type Call = { url: string; body: string };

export function fakeFetch(options: FakeOptions): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const doFetch: FetchLike = async (url, init) => {
    const body =
      init?.body instanceof URLSearchParams ? (init.body.get("data") ?? "") : String(init?.body ?? "");
    calls.push({ url, body });
    const failure = options.fail?.(url, body);
    if (failure) return failure;

    const tmr = /\/MapServer\/(\d+)\/query\?(.*)$/.exec(url);
    if (tmr) {
      const layer = Number(tmr[1]);
      const params = new URLSearchParams(tmr[2]);
      const all = options.tmr[layer] ?? [];
      if (params.get("returnCountOnly") === "true") {
        return Response.json({ count: options.reportedCount?.[layer] ?? all.length });
      }
      const offset = Number(params.get("resultOffset") ?? 0);
      const requested = Number(params.get("resultRecordCount") ?? 2000);
      const size = Math.min(requested, options.pageCap ?? requested);
      const features = all.slice(offset, offset + size);
      return Response.json({
        type: "FeatureCollection",
        features,
        ...(offset + features.length < all.length ? { exceededTransferLimit: true } : {}),
      });
    }

    if (url.includes("overpass")) {
      if (body.includes("maxweight")) return Response.json({ elements: options.restrictions });
      if (body.includes("around:")) return Response.json({ elements: options.context });
      if (body.includes("[bridge]")) return Response.json({ elements: options.bridges });
    }
    return new Response("not found", { status: 404 });
  };
  return { fetch: doFetch, calls };
}

// Synthetic TMR features for pagination tests. Geometry is a short line inside the demo area.
export function syntheticTmrFeatures(count: number, firstObjectId = 1_000_000): unknown[] {
  return Array.from({ length: count }, (_, i) => {
    const lon = 153.0 + (i % 100) * 0.001;
    const lat = -27.5 - Math.floor(i / 100) * 0.001;
    return {
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: [
          [lon, lat],
          [lon + 0.0003, lat],
        ],
      },
      properties: {
        objectid: firstObjectId + i,
        structure_id: `synthetic-${i}`,
        structure_name: `synthetic structure ${i}`,
        structure_type: "Bridge",
        vertical_clearance_m: 4.2,
        on_roads: null,
        over_roads: null,
        structure_manager: "synthetic",
        record_source: "synthetic",
        vertical_clearance_date: 0,
        tmr_pub_date: 0,
        latitude: lat,
        longitude: lon,
        label: "4.2m",
      },
    };
  });
}
