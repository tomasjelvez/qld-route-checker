import { describe, expect, it } from "vitest";
import { checkRequestSchema, MAX_GEOJSON_POINTS } from "@/api/schema.ts";

const vehicle = { heightM: 4.3, widthM: 2.5, lengthM: 26, massT: 60 };
const points = { type: "points", origin: [153.4, -28.0], destination: [153.17, -27.38], profile: "truck" };
const parse = (body: unknown) => checkRequestSchema.safeParse(body);

describe("check request validation", () => {
  it("accepts the plan's example request", () => {
    expect(parse({ route: points, vehicle }).success).toBe(true);
  });

  it("accepts a GeoJSON LineString and a saved scenario", () => {
    const geojson = {
      type: "geojson",
      geometry: {
        type: "LineString",
        coordinates: [
          [153.1, -27.5],
          [153.2, -27.6],
        ],
      },
    };
    expect(parse({ route: geojson, vehicle }).success).toBe(true);
    expect(parse({ route: { type: "scenario", id: "logan-river-car" }, vehicle }).success).toBe(true);
  });

  it("rejects non-finite numbers, including JSON 1e400", () => {
    const body = JSON.parse(
      '{"route":{"type":"points","origin":[153.4,-28],"destination":[153.17,-27.38],"profile":"truck"},"vehicle":{"heightM":1e400,"widthM":2.5,"lengthM":26,"massT":60}}',
    );
    expect(body.vehicle.heightM).toBe(Number.POSITIVE_INFINITY);
    expect(parse(body).success).toBe(false);
    expect(parse({ route: points, vehicle: { ...vehicle, massT: Number.NaN } }).success).toBe(false);
  });

  it.each(["heightM", "widthM", "lengthM", "massT"])("rejects a zero or negative %s", (key) => {
    expect(parse({ route: points, vehicle: { ...vehicle, [key]: 0 } }).success).toBe(false);
    expect(parse({ route: points, vehicle: { ...vehicle, [key]: -1 } }).success).toBe(false);
  });

  it("rejects out-of-range coordinates", () => {
    expect(parse({ route: { ...points, origin: [200, -28] }, vehicle }).success).toBe(false);
    expect(parse({ route: { ...points, origin: [153.4, -95] }, vehicle }).success).toBe(false);
  });

  it("rejects coordinates sent as [latitude, longitude] with a clear message", () => {
    const r = parse({ route: { ...points, origin: [-28.0, 153.4] }, vehicle });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toMatch(/latitude|Too big/);
    const swappedInRange = parse({ route: { ...points, destination: [-27.38, 153.17] }, vehicle });
    expect(swappedInRange.success).toBe(false);
  });

  it(`rejects more than ${MAX_GEOJSON_POINTS} GeoJSON points`, () => {
    const coordinates = Array.from({ length: MAX_GEOJSON_POINTS + 1 }, (_, i) => [153 + i * 1e-6, -27.5]);
    expect(
      parse({ route: { type: "geojson", geometry: { type: "LineString", coordinates } }, vehicle }).success,
    ).toBe(false);
  });

  it("rejects unknown fields and route types", () => {
    expect(parse({ route: points, vehicle, extra: 1 }).success).toBe(false);
    expect(parse({ route: { ...points, type: "here" }, vehicle }).success).toBe(false);
    expect(
      parse({ route: { type: "geojson", geometry: { type: "Point", coordinates: [153, -27] } }, vehicle })
        .success,
    ).toBe(false);
  });
});
