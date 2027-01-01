import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodePolyline } from "@/routing/polyline.ts";

describe("decodePolyline", () => {
  it("decodes Google's reference example at precision 5", () => {
    expect(decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@", 5)).toEqual([
      [-120.2, 38.5],
      [-120.95, 40.7],
      [-126.453, 43.252],
    ]);
  });

  it("decodes a real Valhalla route with 6 decimals inside Queensland", () => {
    const res = JSON.parse(readFileSync("data/phase0/samples/valhalla-logan-pachwy-auto.json", "utf8"));
    const coords = decodePolyline(res.trip.legs[0].shape);
    expect(coords.length).toBeGreaterThan(2);
    for (const [lon, lat] of coords) {
      expect(lon).toBeGreaterThan(153.1);
      expect(lon).toBeLessThan(153.3);
      expect(lat).toBeGreaterThan(-27.8);
      expect(lat).toBeLessThan(-27.6);
    }
    // Read with the wrong precision, the same route would be 10 times too far out.
    expect(decodePolyline(res.trip.legs[0].shape, 5)[0]![1]).toBeLessThan(-270);
  });

  it("rejects a truncated polyline", () => {
    expect(() => decodePolyline("_p~iF~ps|U_")).toThrow(/Truncated/);
  });
});
