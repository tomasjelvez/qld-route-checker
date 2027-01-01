import { z } from "zod";
import { DEMO_AREA } from "../domain/area.ts";
import { metresToMm } from "../domain/units.ts";
import { fetchJson, HttpError, type HttpOptions } from "./http.ts";

export const TMR_SERVICE =
  "https://spatial-gis.information.qld.gov.au/arcgis/rest/services/Transportation/StateRoadInformation/MapServer";
export const TMR_LAYERS = [21, 22, 23, 24] as const;
export const TMR_PAGE_SIZE = 2000;
export const TMR_SOURCE = "tmr_structure_clearance";
export const TMR_LICENCE = "CC BY 3.0 AU, © State of Queensland (Transport and Main Roads)";

const lon = z.number().min(-180).max(180);
const lat = z.number().min(-90).max(90);
const position = z.tuple([lon, lat]).rest(z.number());
const epochMs = z.number().int().nonnegative();

// Properties exactly as published (checked against all 369 demo-area records in Phase 0).
// Strict: a new or renamed field is a rejection with a reason, not silently ignored.
export const tmrFeatureSchema = z.object({
  type: z.literal("Feature"),
  id: z.number().int().optional(),
  geometry: z.object({ type: z.literal("LineString"), coordinates: z.array(position).min(2) }),
  properties: z.strictObject({
    objectid: z.number().int().positive(),
    structure_id: z.string().min(1),
    structure_name: z.string().nullable(),
    structure_type: z.string().nullable(),
    vertical_clearance_m: z.number().nullable(),
    on_roads: z.string().nullable(),
    over_roads: z.string().nullable(),
    structure_manager: z.string().nullable(),
    record_source: z.string().nullable(),
    vertical_clearance_date: epochMs.nullable(),
    tmr_pub_date: epochMs.nullable(),
    latitude: lat,
    longitude: lon,
    label: z.string().nullable(),
  }),
});

export type TmrFeature = z.infer<typeof tmrFeatureSchema>;

export type StructureRow = {
  source_layer: number;
  source_object_id: number;
  structure_id: string;
  name: string | null;
  type: string | null;
  manager: string | null;
  clearance_mm: number | null;
  clearance_date: string | null;
  on_roads: string | null;
  over_roads: string | null;
  record_url: string;
  raw: unknown;
  geojson: string;
};

export type Rejected = { layer: number; objectid: unknown; reasons: string[]; raw: unknown };

export type TmrLayerResult = {
  layer: number;
  url: string;
  expectedCount: number;
  downloaded: number;
  rows: StructureRow[];
  rejected: Rejected[];
  clearanceNotUsable: number[]; // objectids whose clearance is null, zero or negative
};

function queryUrl(layer: number, params: Record<string, string>): string {
  const envelope = JSON.stringify({
    xmin: DEMO_AREA.west,
    ymin: DEMO_AREA.south,
    xmax: DEMO_AREA.east,
    ymax: DEMO_AREA.north,
    spatialReference: { wkid: 4326 },
  });
  const q = new URLSearchParams({
    where: "1=1",
    geometry: envelope,
    geometryType: "esriGeometryEnvelope",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    ...params,
  });
  return `${TMR_SERVICE}/${layer}/query?${q}`;
}

export function recordUrl(layer: number, objectid: number): string {
  const q = new URLSearchParams({
    where: `objectid=${objectid}`,
    outFields: "*",
    outSR: "4326",
    f: "geojson",
  });
  return `${TMR_SERVICE}/${layer}/query?${q}`;
}

// ArcGIS reports many errors as HTTP 200 with an "error" body.
function assertNoArcgisError(body: unknown, url: string): void {
  if (body && typeof body === "object" && "error" in body) {
    throw new HttpError(
      `ArcGIS error: ${JSON.stringify((body as { error: unknown }).error).slice(0, 200)}`,
      200,
      url,
    );
  }
}

const countSchema = z.object({ count: z.number().int().nonnegative() });
const pageSchema = z.object({
  type: z.literal("FeatureCollection"),
  features: z.array(z.unknown()),
  exceededTransferLimit: z.boolean().optional(),
  properties: z.object({ exceededTransferLimit: z.boolean().optional() }).optional(),
});

export async function fetchTmrLayer(layer: number, http: HttpOptions = {}): Promise<unknown[]> {
  const countUrl = queryUrl(layer, { returnCountOnly: "true", f: "json" });
  const countBody = await fetchJson(countUrl, {}, http);
  assertNoArcgisError(countBody, countUrl);
  const expected = countSchema.parse(countBody).count;

  const features: unknown[] = [];
  const maxPages = Math.ceil(expected / TMR_PAGE_SIZE) + 2;
  for (let page = 0; page < maxPages; page++) {
    const url = queryUrl(layer, {
      outFields: "*",
      outSR: "4326",
      orderByFields: "objectid",
      resultOffset: String(features.length),
      resultRecordCount: String(TMR_PAGE_SIZE),
      f: "geojson",
    });
    const body = await fetchJson(url, {}, http);
    assertNoArcgisError(body, url);
    const parsed = pageSchema.parse(body);
    features.push(...parsed.features);
    const more = parsed.exceededTransferLimit ?? parsed.properties?.exceededTransferLimit ?? false;
    // Advance by what was actually returned: the server may cap pages below TMR_PAGE_SIZE.
    if (parsed.features.length === 0 || (!more && features.length >= expected)) break;
  }

  if (features.length !== expected) {
    throw new Error(
      `TMR layer ${layer}: downloaded ${features.length} records but the service count is ${expected}`,
    );
  }
  const ids = features.map((f) => (f as { properties?: { objectid?: unknown } })?.properties?.objectid);
  if (new Set(ids).size !== ids.length)
    throw new Error(`TMR layer ${layer}: duplicate objectid across pages`);
  return features;
}

export function transformTmrLayer(layer: number, features: unknown[]): TmrLayerResult {
  const result: TmrLayerResult = {
    layer,
    url: queryUrl(layer, { outFields: "*", outSR: "4326", f: "geojson" }),
    expectedCount: features.length,
    downloaded: features.length,
    rows: [],
    rejected: [],
    clearanceNotUsable: [],
  };
  for (const raw of features) {
    const parsed = tmrFeatureSchema.safeParse(raw);
    if (!parsed.success) {
      result.rejected.push({
        layer,
        objectid: (raw as { properties?: { objectid?: unknown } })?.properties?.objectid ?? null,
        reasons: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
        raw,
      });
      continue;
    }
    const p = parsed.data.properties;
    const clearanceMm = metresToMm(p.vertical_clearance_m);
    if (clearanceMm === null) result.clearanceNotUsable.push(p.objectid);
    result.rows.push({
      source_layer: layer,
      source_object_id: p.objectid,
      structure_id: p.structure_id,
      name: p.structure_name,
      type: p.structure_type,
      manager: p.structure_manager,
      clearance_mm: clearanceMm,
      clearance_date:
        p.vertical_clearance_date === null ? null : new Date(p.vertical_clearance_date).toISOString(),
      on_roads: p.on_roads,
      over_roads: p.over_roads,
      record_url: recordUrl(layer, p.objectid),
      raw,
      geojson: JSON.stringify(parsed.data.geometry),
    });
  }
  return result;
}
