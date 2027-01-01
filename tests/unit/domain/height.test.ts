import { describe, expect, it } from "vitest";
import { heightStatus } from "@/domain/height.ts";
import type { Relation } from "@/domain/height.ts";

const mm = (m: number | null) => (m === null ? null : Math.round(m * 1000));

// Plan, Phase 3: height rule table (review margin 200 mm).
describe("height rule table", () => {
  it.each<[number, number | null, Relation, string]>([
    [4.3, 4.2, "under", "conflict"],
    [4.3, 4.3, "under", "conflict"],
    [4.3, 4.301, "under", "review"],
    [4.3, 4.499, "under", "review"],
    [4.3, 4.5, "under", "no_known_conflict"],
    [4.3, null, "under", "no_data"],
    [4.3, 0, "under", "no_data"],
    [4.3, 4.2, "ambiguous", "review"],
    [4.3, 6.0, "ambiguous", "review"],
    [4.3, null, "ambiguous", "no_data"],
    [4.3, 4.2, "over", "excluded"],
  ])("vehicle %d m, clearance %s m, %s -> %s", (vehicle, clearance, relation, expected) => {
    const r = heightStatus({
      clearanceMm: mm(clearance),
      vehicleHeightMm: mm(vehicle)!,
      relation,
      reviewMarginMm: 200,
    });
    expect(r.status).toBe(expected);
    expect(r.reason.length).toBeGreaterThan(10);
  });

  it("excludes adjacent structures too, with a reason", () => {
    const r = heightStatus({
      clearanceMm: 3600,
      vehicleHeightMm: 4300,
      relation: "adjacent",
      reviewMarginMm: 200,
    });
    expect(r.status).toBe("excluded");
    expect(r.reason).toMatch(/does not pass under/);
  });

  it("treats a negative clearance as no data", () => {
    expect(heightStatus({ clearanceMm: -100, vehicleHeightMm: 4300, relation: "under" }).status).toBe(
      "no_data",
    );
  });

  it("uses 200 mm as the default review margin and lets it be configured", () => {
    const base = { clearanceMm: 4450, vehicleHeightMm: 4300, relation: "under" as const };
    expect(heightStatus(base).status).toBe("review");
    expect(heightStatus({ ...base, reviewMarginMm: 100 }).status).toBe("no_known_conflict");
  });

  it("reports the margin in mm", () => {
    expect(heightStatus({ clearanceMm: 3600, vehicleHeightMm: 4300, relation: "under" }).marginMm).toBe(-700);
    expect(heightStatus({ clearanceMm: null, vehicleHeightMm: 4300, relation: "under" }).marginMm).toBeNull();
  });

  it("says plainly when an ambiguous structure is too low (decision D4)", () => {
    const r = heightStatus({ clearanceMm: 3000, vehicleHeightMm: 4300, relation: "ambiguous" });
    expect(r.status).toBe("review");
    expect(r.reason).toMatch(/would not fit/);
    expect(r.reason).toMatch(/3\.0 m/);
  });

  it("never describes a result as safe, legal, approved, compliant or verified", () => {
    const relations: Relation[] = ["under", "over", "adjacent", "ambiguous"];
    for (const relation of relations) {
      for (const clearanceMm of [null, 0, 3000, 4300, 4400, 4500, 9000]) {
        const { reason } = heightStatus({ clearanceMm, vehicleHeightMm: 4300, relation });
        expect(reason).not.toMatch(/\b(safe|legal|approved|compliant|verified)\b/i);
      }
    }
  });
});
