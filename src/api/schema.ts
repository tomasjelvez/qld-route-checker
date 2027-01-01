import { z } from "zod";

export const MAX_BODY_BYTES = 1_000_000;
export const MAX_GEOJSON_POINTS = 20_000;

// Zod 4 numbers reject NaN and ±Infinity (e.g. JSON 1e400), so only finite values pass.
const position = z
  .tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])
  .refine(([lon, lat]) => !(lon >= -45 && lon <= -9 && lat >= 110 && lat <= 155), {
    message: "Coordinates look like [latitude, longitude]; send [longitude, latitude].",
  });

export const vehicleSchema = z.strictObject({
  heightM: z.number().positive().max(10),
  widthM: z.number().positive().max(6),
  lengthM: z.number().positive().max(60),
  massT: z.number().positive().max(250),
});

export const checkRequestSchema = z.strictObject({
  route: z.discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("points"),
      origin: position,
      destination: position,
      profile: z.enum(["truck", "car"]),
    }),
    z.strictObject({
      type: z.literal("geojson"),
      geometry: z.strictObject({
        type: z.literal("LineString"),
        coordinates: z.array(position).min(2).max(MAX_GEOJSON_POINTS),
      }),
    }),
    z.strictObject({ type: z.literal("scenario"), id: z.string().min(1).max(100) }),
  ]),
  vehicle: vehicleSchema,
});

export type CheckRequest = z.infer<typeof checkRequestSchema>;

export const ERROR_CODES = [
  "INVALID_INPUT",
  "OUT_OF_AREA",
  "ROUTE_NOT_FOUND",
  "ROUTING_UNAVAILABLE",
  "DATA_UNAVAILABLE",
  "RATE_LIMITED",
] as const;
export type ApiErrorCode = (typeof ERROR_CODES)[number];

export const errorResponseSchema = z.strictObject({
  error: z.strictObject({ code: z.enum(ERROR_CODES), message: z.string().min(1) }),
});

const status = z.enum(["conflict", "review", "no_data", "no_known_conflict"]);
const relation = z.enum(["under", "over", "adjacent", "ambiguous"]);
const quantity = z.strictObject({ value: z.number(), unit: z.enum(["m", "t"]) });
const lonLat = z.tuple([z.number(), z.number()]);
const source = z.strictObject({
  kind: z.enum(["tmr_structure", "osm_restriction", "osm_bridge"]),
  name: z.string().min(1),
  recordId: z.string().min(1),
  url: z.url(),
  recordDate: z.string().nullable(),
  fetchedAt: z.string().min(1),
  licence: z.string().min(1),
  rawValue: z.string().nullable(),
});
const sourceDetail = source.extend({
  relation,
  status: z.union([status, z.literal("excluded")]),
  value: quantity.nullable(),
  reason: z.string().min(1),
});
const common = {
  id: z.string().min(1),
  distanceAlongRouteM: z.number().nonnegative(),
  structureName: z.string().nullable(),
  relation,
  reason: z.string().min(1),
  source,
  sources: z.array(sourceDetail).min(1),
  position: lonLat,
};

// Plan section 7.4, plus the notices and attribution the UI must show.
export const checkResponseSchema = z.strictObject({
  overallStatus: status,
  summary: z.strictObject({ conflict: z.number().int(), review: z.number().int(), noData: z.number().int() }),
  route: z.strictObject({
    provider: z.enum(["valhalla", "geojson", "saved"]),
    profile: z.enum(["truck", "car"]).nullable(),
    distanceM: z.number().nonnegative(),
    geometry: z.strictObject({ type: z.literal("LineString"), coordinates: z.array(lonLat).min(2) }),
    cached: z.boolean(),
    savedAt: z.string().nullable(),
    scenarioId: z.string().nullable(),
  }),
  segments: z.array(
    z.strictObject({
      fromM: z.number(),
      toM: z.number(),
      status,
      geometry: z.strictObject({ type: z.literal("LineString"), coordinates: z.array(lonLat).min(2) }),
    }),
  ),
  findings: z.array(
    z.strictObject({
      ...common,
      status,
      check: z.enum(["height", "weight"]),
      limit: quantity.nullable(),
      vehicle: quantity,
      marginM: z.number().nullable(),
      marginT: z.number().nullable(),
    }),
  ),
  excluded: z.array(z.strictObject({ ...common, check: z.literal("height") })),
  coverage: z.strictObject({
    height: z.literal("official_data_with_gaps"),
    weight: z.literal("partial"),
    width: z.literal("not_checked"),
    length: z.literal("not_checked"),
    legalAccess: z.literal("not_checked"),
  }),
  notices: z.array(z.string()).min(1),
  disclaimer: z.string().min(1),
  attribution: z.array(z.string()).min(1),
  dataFetchedAt: z.record(z.string(), z.string()),
});

export type CheckResponse = z.infer<typeof checkResponseSchema>;
