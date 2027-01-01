import { z } from "zod";

const lon = z.number().min(-180).max(180);
const lat = z.number().min(-90).max(90);
const position = z.tuple([lon, lat]).rest(z.number());
const epochMs = z.number().int().nonnegative();

// Properties exactly as published by TMR layers 21-24. Strict so that schema drift is reported.
export const tmrPropertiesSchema = z.strictObject({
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
});

export const tmrFeatureSchema = z.object({
  type: z.literal("Feature"),
  id: z.number().int().optional(),
  geometry: z.discriminatedUnion("type", [
    z.object({ type: z.literal("LineString"), coordinates: z.array(position).min(2) }),
    z.object({ type: z.literal("MultiLineString"), coordinates: z.array(z.array(position).min(2)).min(1) }),
  ]),
  properties: tmrPropertiesSchema,
});

export type TmrFeature = z.infer<typeof tmrFeatureSchema>;

export type ValidationReport = {
  valid: TmrFeature[];
  invalid: { index: number; objectid: unknown; issues: string[] }[];
};

export function validateTmrFeatures(features: unknown[]): ValidationReport {
  const report: ValidationReport = { valid: [], invalid: [] };
  features.forEach((f, index) => {
    const parsed = tmrFeatureSchema.safeParse(f);
    if (parsed.success) {
      report.valid.push(parsed.data);
    } else {
      report.invalid.push({
        index,
        objectid: (f as { properties?: { objectid?: unknown } })?.properties?.objectid,
        issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      });
    }
  });
  return report;
}
