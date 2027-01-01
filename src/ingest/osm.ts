import { z } from "zod";
import { DEMO_AREA } from "../domain/area.ts";
import { parseOsmHeight, parseOsmWeight } from "../domain/units.ts";
import { fetchJson, type HttpOptions } from "./http.ts";

export const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
export const OSM_LICENCE = "ODbL 1.0, © OpenStreetMap contributors";
export const OSM_CONTEXT_RADIUS_M = 60;
export const RESTRICTION_KINDS = ["maxheight", "maxheight:physical", "maxweight"] as const;
export type RestrictionKind = (typeof RESTRICTION_KINDS)[number];

const bbox = `${DEMO_AREA.south},${DEMO_AREA.west},${DEMO_AREA.north},${DEMO_AREA.east}`;

export const RESTRICTIONS_QUERY =
  `[out:json][timeout:180];` +
  `(nwr[maxheight](${bbox});nwr["maxheight:physical"](${bbox});nwr[maxweight](${bbox}););out tags geom;`;

export const BRIDGES_QUERY =
  `[out:json][timeout:180];` +
  `(way[highway][bridge][bridge!=no](${bbox});way[railway][bridge][bridge!=no](${bbox}););out tags geom;`;

// Ways near each official structure, used as evidence for the route-structure relation (decision D1).
export function contextQuery(points: { lat: number; lon: number }[]): string {
  const r = OSM_CONTEXT_RADIUS_M;
  const stmts = points
    .map(({ lat, lon }) => `way(around:${r},${lat},${lon})[highway];way(around:${r},${lat},${lon})[railway];`)
    .join("");
  return `[out:json][timeout:180];(${stmts});out tags geom;`;
}

const point = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) });
const element = z.object({
  type: z.enum(["node", "way", "relation"]),
  id: z.number().int().positive(),
  tags: z.record(z.string(), z.string()).optional(),
  lat: z.number().optional(),
  lon: z.number().optional(),
  geometry: z.array(point.nullable()).optional(),
});
export type OsmElement = z.infer<typeof element>;

const overpassResponse = z.object({
  elements: z.array(element),
  // Overpass reports timeouts and memory errors here while still answering HTTP 200.
  remark: z.string().optional(),
});

export async function runOverpass(query: string, http: HttpOptions = {}): Promise<OsmElement[]> {
  const body = await fetchJson(
    OVERPASS_URL,
    { method: "POST", body: new URLSearchParams({ data: query }) },
    { timeoutMs: 200_000, ...http },
  );
  const parsed = overpassResponse.parse(body);
  if (parsed.remark && /error|timed out|runtime/i.test(parsed.remark)) {
    throw new Error(`Overpass returned an incomplete result: ${parsed.remark.slice(0, 200)}`);
  }
  return parsed.elements;
}

export type SkippedElement = { type: string; id: number; reason: string };

// GeoJSON string in WGS84, or null when the element has no usable geometry.
function toGeoJson(e: OsmElement): string | null {
  if (e.type === "node" && e.lat !== undefined && e.lon !== undefined) {
    return JSON.stringify({ type: "Point", coordinates: [e.lon, e.lat] });
  }
  if (e.type === "way" && e.geometry && e.geometry.length >= 2 && e.geometry.every((g) => g !== null)) {
    return JSON.stringify({ type: "LineString", coordinates: e.geometry.map((g) => [g!.lon, g!.lat]) });
  }
  return null;
}

export type RestrictionRow = {
  osm_type: "node" | "way";
  osm_id: number;
  kind: RestrictionKind;
  raw_value: string;
  parse_status: "value" | "none" | "unknown" | "invalid";
  value_mm: number | null;
  value_kg: number | null;
  road_name: string | null;
  geojson: string;
};

export type RestrictionResult = {
  rows: RestrictionRow[];
  skipped: SkippedElement[];
  notUsable: { osm_type: string; osm_id: number; kind: string; raw_value: string; reason: string }[];
};

export function transformRestrictions(elements: OsmElement[]): RestrictionResult {
  const result: RestrictionResult = { rows: [], skipped: [], notUsable: [] };
  const seen = new Set<string>();
  for (const e of elements) {
    if (e.type === "relation") {
      result.skipped.push({ type: e.type, id: e.id, reason: "relations are not loaded" });
      continue;
    }
    const key = `${e.type}/${e.id}`;
    if (seen.has(key)) continue; // the union query can return the same element twice
    seen.add(key);
    const geojson = toGeoJson(e);
    if (!geojson) {
      result.skipped.push({ type: e.type, id: e.id, reason: "no usable geometry" });
      continue;
    }
    for (const kind of RESTRICTION_KINDS) {
      const raw = e.tags?.[kind];
      if (raw === undefined) continue;
      const row: RestrictionRow = {
        osm_type: e.type,
        osm_id: e.id,
        kind,
        raw_value: raw,
        parse_status: "invalid",
        value_mm: null,
        value_kg: null,
        road_name: e.tags?.name ?? e.tags?.ref ?? null,
        geojson,
      };
      if (kind === "maxweight") {
        const w = parseOsmWeight(raw);
        row.parse_status = w.kind;
        if (w.kind === "value") row.value_kg = w.kg;
        if (w.kind === "invalid") result.notUsable.push({ ...pick(row), reason: w.reason });
      } else {
        const h = parseOsmHeight(raw);
        row.parse_status = h.kind;
        if (h.kind === "value") row.value_mm = h.mm;
        if (h.kind === "invalid" || h.kind === "unknown")
          result.notUsable.push({ ...pick(row), reason: h.reason });
      }
      result.rows.push(row);
    }
  }
  return result;
}

const pick = (r: RestrictionRow) => ({
  osm_type: r.osm_type,
  osm_id: r.osm_id,
  kind: r.kind,
  raw_value: r.raw_value,
});

export type WayRow = { osm_id: number; tags: Record<string, string>; geojson: string };

export function transformWays(elements: OsmElement[]): { rows: WayRow[]; skipped: SkippedElement[] } {
  const rows: WayRow[] = [];
  const skipped: SkippedElement[] = [];
  const seen = new Set<number>();
  for (const e of elements) {
    if (e.type !== "way") {
      skipped.push({ type: e.type, id: e.id, reason: "only ways are loaded" });
      continue;
    }
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const geojson = toGeoJson(e);
    if (!geojson) {
      skipped.push({ type: e.type, id: e.id, reason: "no usable geometry" });
      continue;
    }
    rows.push({ osm_id: e.id, tags: e.tags ?? {}, geojson });
  }
  return { rows, skipped };
}
