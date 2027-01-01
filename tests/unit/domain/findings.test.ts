import { describe, expect, it } from "vitest";
import {
  assembleResult,
  type HeightObservation,
  type SourceRef,
  type WeightObservation,
} from "@/domain/findings.ts";

const src = (recordId: string, kind: SourceRef["kind"] = "tmr_structure"): SourceRef => ({
  kind,
  dataset: kind === "tmr_structure" ? "TMR structure clearances" : "OpenStreetMap",
  recordId,
  url: `https://example.invalid/${recordId}`,
  recordDate: null,
  fetchedAt: "2027-01-01T00:00:00.000Z",
  licence: "synthetic",
  rawValue: null,
});

const tmr = (
  o: Partial<HeightObservation> & { alongM: number; clearanceMm: number | null },
): HeightObservation => ({
  origin: "tmr",
  groupKey: "synthetic-1",
  name: "synthetic structure",
  relation: "under",
  relationReason: "Route crosses the structure line at 90°.",
  source: src(`tmr-${o.alongM}-${o.clearanceMm}`),
  ...o,
});

const osm = (o: Partial<HeightObservation> & { alongM: number }): HeightObservation => ({
  origin: "osm_value",
  groupKey: null,
  name: "synthetic OSM way",
  relation: "under",
  relationReason: "The route travels along a way tagged with a height limit.",
  clearanceMm: null,
  source: src(`osm-${o.alongM}`, "osm_restriction"),
  ...o,
});

const vehicle = { heightMm: 4300, massKg: 60_000 };
const run = (height: HeightObservation[], weight: WeightObservation[] = [], routeLengthM = 2000) =>
  assembleResult({ routeLengthM, vehicle, reviewMarginMm: 200, height, weight });

describe("assembleResult", () => {
  it("merges records of one structure on the same pass, keeping the most restrictive value and every source", () => {
    const res = run([tmr({ alongM: 500, clearanceMm: 4500 }), tmr({ alongM: 520, clearanceMm: 4400 })]);
    expect(res.findings).toHaveLength(1);
    const f = res.findings[0]!;
    expect(f).toMatchObject({ status: "review", limit: { value: 4.4, unit: "m" }, marginM: 0.1 });
    expect(f.sources).toHaveLength(2);
  });

  // Regression: Oxenford (2 lines under, 2 ambiguous) said relation "under" with an ambiguous reason.
  it("attaches an OSM limit that covers two structures to both of them", () => {
    const res = run([
      tmr({ alongM: 443, clearanceMm: 4100, groupKey: "a" }),
      tmr({ alongM: 453, clearanceMm: 4200, groupKey: "b" }),
      osm({ alongM: 450, clearanceMm: 4100, spanM: [400, 500] }),
    ]);
    expect(res.findings).toHaveLength(2);
    for (const f of res.findings) {
      expect(f.limit?.value).toBe(4.1);
      expect(f.sources.some((s) => s.kind === "osm_restriction")).toBe(true);
    }
  });

  it("does not chain OSM limits through each other onto a structure", () => {
    const res = run([
      tmr({ alongM: 500, clearanceMm: 5000, groupKey: "a" }),
      osm({
        alongM: 495,
        clearanceMm: 5000,
        spanM: [470, 520],
        source: { ...src("osm-near", "osm_restriction") },
      }),
      osm({
        alongM: 600,
        clearanceMm: 3000,
        spanM: [540, 700],
        source: { ...src("osm-far", "osm_restriction") },
      }),
    ]);
    const official = res.findings.find((f) => f.sources.some((s) => s.kind === "tmr_structure"))!;
    expect(official.sources.map((s) => s.recordId)).not.toContain("osm-far");
    expect(official.status).toBe("no_known_conflict");
    // The far limit is its own OSM-only finding.
    expect(res.findings.find((f) => f.sources.every((s) => s.recordId === "osm-far"))?.status).toBe(
      "conflict",
    );
  });

  it("gives the same findings whatever order the records arrive in", () => {
    const records = [
      tmr({ alongM: 2185, clearanceMm: 3600, groupKey: "sb" }),
      tmr({ alongM: 2214, clearanceMm: 3600, groupKey: "nb" }),
      { ...osm({ alongM: 2149 }), origin: "osm_no_value" as const, source: src("bridge", "osm_bridge") },
      osm({ alongM: 2234, clearanceMm: 3600, spanM: [2122, 2347], source: src("road", "osm_restriction") }),
      osm({ alongM: 1992, clearanceMm: 3600, spanM: [1858, 2126], source: src("phys", "osm_restriction") }),
    ];
    const key = (r: ReturnType<typeof run>) =>
      r.findings
        .map(
          (f) =>
            `${f.status}|${f.limit?.value}|${f.sources
              .map((s) => s.recordId)
              .sort()
              .join(",")}`,
        )
        .sort();
    expect(key(run([...records].reverse()))).toEqual(key(run(records)));
  });

  it("takes the relation from the record that decides the status when merging lines", () => {
    const res = run([
      tmr({ alongM: 500, clearanceMm: 5400, relation: "under" }),
      tmr({
        alongM: 505,
        clearanceMm: 5400,
        relation: "ambiguous",
        relationReason: "The route passes 10.5 m from the structure line.",
      }),
      tmr({ alongM: 510, clearanceMm: 5400, relation: "under" }),
    ]);
    expect(res.findings).toHaveLength(1);
    const f = res.findings[0]!;
    expect(f.status).toBe("review");
    expect(f.relation).toBe("ambiguous");
    expect(f.reason).toMatch(/not clear whether the route passes under/);
  });

  it("reports under when an under record decides the status", () => {
    const f = run([
      tmr({ alongM: 500, clearanceMm: 4000, relation: "under" }),
      tmr({ alongM: 505, clearanceMm: 5400, relation: "ambiguous" }),
    ]).findings[0]!;
    expect(f).toMatchObject({ status: "conflict", relation: "under" });
    expect(f.reason).not.toMatch(/not clear/);
  });

  it("keeps two passes under the same structure as two findings", () => {
    const res = run([tmr({ alongM: 300, clearanceMm: 4000 }), tmr({ alongM: 1500, clearanceMm: 4000 })]);
    expect(res.findings.map((f) => f.distanceAlongRouteM)).toEqual([300, 1500]);
  });

  it("uses the more restrictive of TMR and OSM and shows both (plan 6.2)", () => {
    const res = run([tmr({ alongM: 500, clearanceMm: 5700 }), osm({ alongM: 510, clearanceMm: 4400 })]);
    expect(res.findings).toHaveLength(1);
    expect(res.findings[0]).toMatchObject({ status: "review", limit: { value: 4.4, unit: "m" } });
    expect(res.findings[0]!.sources.map((s) => s.kind)).toEqual(["tmr_structure", "osm_restriction"]);
    expect(res.findings[0]!.reason).toMatch(/OpenStreetMap/);
  });

  it("never lets OSM improve an official no-data structure (decision D13)", () => {
    const res = run([tmr({ alongM: 500, clearanceMm: null }), osm({ alongM: 505, clearanceMm: 9100 })]);
    expect(res.findings[0]!.status).toBe("no_data");
  });

  it("lets OSM make an official no-data structure worse", () => {
    const res = run([tmr({ alongM: 500, clearanceMm: null }), osm({ alongM: 505, clearanceMm: 3000 })]);
    expect(res.findings[0]!.status).toBe("conflict");
  });

  it("keeps an OSM-only limit at no_data at best, but reports a conflict when it is too low", () => {
    expect(run([osm({ alongM: 500, clearanceMm: 5000 })]).findings[0]!.status).toBe("no_data");
    expect(run([osm({ alongM: 500, clearanceMm: 4000 })]).findings[0]!.status).toBe("conflict");
  });

  it("reports an OSM bridge with no official record as no_data", () => {
    const bridge: HeightObservation = {
      origin: "osm_no_value",
      groupKey: null,
      name: "Meadowlands Road",
      alongM: 900,
      relation: "under",
      relationReason:
        "OpenStreetMap maps a bridge crossing the route; no official clearance record exists within 30 m.",
      clearanceMm: null,
      source: src("osm-bridge-1", "osm_bridge"),
    };
    const f = run([bridge]).findings[0]!;
    expect(f).toMatchObject({ status: "no_data", limit: null });
    expect(f.reason).toMatch(/no official clearance record/);
  });

  it("turns a structure the route only passes over into one excluded entry with its reason", () => {
    const res = run([
      tmr({ alongM: 500, clearanceMm: 3600, relation: "over", relationReason: "Route runs along the deck." }),
      tmr({ alongM: 520, clearanceMm: 3600, relation: "over", relationReason: "Route runs along the deck." }),
    ]);
    expect(res.findings).toEqual([]);
    expect(res.excluded).toHaveLength(1);
    expect(res.excluded[0]!.reason).toMatch(/along the deck/);
    expect(res.excluded[0]!.sources).toHaveLength(2);
  });

  it("splits the route into segments of at most 500 m, each with the worst status in it", () => {
    const res = run(
      [
        tmr({ alongM: 600, clearanceMm: 4000, groupKey: "a" }),
        tmr({ alongM: 700, clearanceMm: 4400, groupKey: "b" }),
      ],
      [],
      1250,
    );
    expect(res.segments).toEqual([
      { fromM: 0, toM: 416.7, status: "no_known_conflict" },
      { fromM: 416.7, toM: 833.3, status: "conflict" },
      { fromM: 833.3, toM: 1250, status: "no_known_conflict" },
    ]);
    // Both structures in the same segment are listed.
    expect(res.findings.map((f) => f.status)).toEqual(["conflict", "review"]);
  });

  it("orders findings by severity, then distance, and sets the overall status and summary", () => {
    const res = run([
      tmr({ alongM: 100, clearanceMm: null, groupKey: "a" }),
      tmr({ alongM: 900, clearanceMm: 4000, groupKey: "b" }),
      tmr({ alongM: 500, clearanceMm: 4400, groupKey: "c" }),
    ]);
    expect(res.findings.map((f) => f.status)).toEqual(["conflict", "review", "no_data"]);
    expect(res.overallStatus).toBe("conflict");
    expect(res.summary).toEqual({ conflict: 1, review: 1, noData: 1 });
  });

  it("gives no_known_conflict overall when nothing was found", () => {
    const res = run([]);
    expect(res.overallStatus).toBe("no_known_conflict");
    expect(res.segments.every((s) => s.status === "no_known_conflict")).toBe(true);
  });

  it("checks weight against OSM maxweight and reports review when over", () => {
    const w: WeightObservation = {
      name: "synthetic bridge",
      alongM: 800,
      relation: "under",
      parse: "value",
      limitKg: 42_500,
      source: src("osm-w-1", "osm_restriction"),
    };
    const f = run([], [w]).findings[0]!;
    expect(f).toMatchObject({
      check: "weight",
      status: "review",
      limit: { value: 42.5, unit: "t" },
      vehicle: { value: 60, unit: "t" },
    });
  });

  it("gives every finding a reason and a source with a URL and download date", () => {
    const res = run([
      tmr({ alongM: 100, clearanceMm: 4000, groupKey: "a" }),
      osm({ alongM: 900, clearanceMm: 4100 }),
      tmr({ alongM: 1500, clearanceMm: null, groupKey: "c", relation: "ambiguous" }),
    ]);
    for (const f of [...res.findings, ...res.excluded]) {
      expect(f.reason.length).toBeGreaterThan(10);
      expect(f.source.url).toMatch(/^https:/);
      expect(f.source.fetchedAt).toBeTruthy();
    }
  });
});
