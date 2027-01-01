import { describe, expect, it } from "vitest";
import { transformRestrictions, transformWays, type OsmElement } from "@/ingest/osm.ts";
import { transformTmrLayer } from "@/ingest/tmr.ts";
import { realSamples } from "../helpers/fake-services.ts";

const samples = realSamples();

describe("transformTmrLayer", () => {
  it("accepts every real record in layers 21-24", () => {
    for (const layer of [21, 22, 23, 24]) {
      const t = transformTmrLayer(layer, samples.tmr[layer]!);
      expect(t.rejected, `layer ${layer}`).toEqual([]);
      expect(t.rows).toHaveLength(samples.tmr[layer]!.length);
    }
  });

  it("converts clearances to integer mm and links each record to its source URL", () => {
    const rows = transformTmrLayer(21, samples.tmr[21]!).rows;
    const logan = rows.find((r) => r.source_object_id === 61)!;
    expect(logan.clearance_mm).toBe(3600);
    expect(logan.record_url).toContain("/MapServer/21/query?where=objectid%3D61");
    expect(rows.every((r) => Number.isInteger(r.clearance_mm))).toBe(true);
  });

  it.each([0, -1.5, null])("keeps a record with clearance %s but never as a usable limit", (value) => {
    const synthetic = structuredClone(samples.tmr[21]![0]) as { properties: Record<string, unknown> };
    synthetic.properties.vertical_clearance_m = value;
    const t = transformTmrLayer(21, [synthetic]);
    expect(t.rows).toHaveLength(1);
    expect(t.rows[0]!.clearance_mm).toBeNull();
    expect(t.clearanceNotUsable).toEqual([synthetic.properties.objectid]);
  });

  it("rejects, with a reason, a record with an unexpected field or geometry", () => {
    const synthetic_extra = structuredClone(samples.tmr[23]![0]) as { properties: Record<string, unknown> };
    synthetic_extra.properties.new_field = "x";
    const synthetic_multi = structuredClone(samples.tmr[23]![1]) as { geometry: unknown };
    synthetic_multi.geometry = { type: "MultiLineString", coordinates: [] };
    const t = transformTmrLayer(23, [synthetic_extra, synthetic_multi]);
    expect(t.rows).toEqual([]);
    expect(t.rejected.map((r) => r.reasons.join(" "))).toEqual([
      expect.stringMatching(/new_field/),
      expect.stringMatching(/geometry\.type/),
    ]);
  });
});

describe("transformRestrictions (real Overpass fixture)", () => {
  const result = transformRestrictions(samples.restrictions as OsmElement[]);

  it("loads nodes and ways, and reports the relations it skips", () => {
    expect(result.skipped.every((s) => s.type === "relation")).toBe(true);
    expect(result.skipped).toHaveLength(3);
    expect(new Set(result.rows.map((r) => r.osm_type))).toEqual(new Set(["node", "way"]));
  });

  it("only carries a number when the parser found a usable value", () => {
    for (const r of result.rows) {
      const hasValue = r.value_mm !== null || r.value_kg !== null;
      expect(hasValue, `${r.osm_type}/${r.osm_id} ${r.kind}=${r.raw_value}`).toBe(r.parse_status === "value");
    }
  });

  it("lists every value it could not use, with the raw text", () => {
    const listed = new Set(result.notUsable.map((n) => `${n.osm_type}/${n.osm_id}/${n.kind}`));
    for (const r of result.rows.filter((x) => x.parse_status === "invalid" || x.parse_status === "unknown")) {
      expect(listed.has(`${r.osm_type}/${r.osm_id}/${r.kind}`)).toBe(true);
    }
    expect(result.notUsable.some((n) => n.raw_value === "default")).toBe(true);
    expect(result.notUsable.some((n) => n.raw_value === "inf")).toBe(true);
  });
});

describe("transformWays", () => {
  it("loads every real bridge way once", () => {
    const { rows, skipped } = transformWays(samples.bridges as OsmElement[]);
    expect(skipped).toEqual([]);
    expect(new Set(rows.map((r) => r.osm_id)).size).toBe(rows.length);
    expect(rows.length).toBe(6735);
  });
});
