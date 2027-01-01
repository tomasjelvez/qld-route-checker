import { describe, expect, it } from "vitest";
import type { XY } from "@/domain/geometry.ts";
import { heightStatus, type Relation } from "@/domain/height.ts";
import { relate } from "@/domain/relation.ts";
import { SEVERITY, type Status } from "@/domain/status.ts";

// Small deterministic PRNG so failures are reproducible.
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rank = (s: Status | "excluded") => (s === "excluded" ? 99 : SEVERITY[s]);

describe("properties", () => {
  it("a taller vehicle never gets a better height result", () => {
    const rand = mulberry32(2027);
    const relations: Relation[] = ["under", "over", "adjacent", "ambiguous"];
    for (let i = 0; i < 20_000; i++) {
      const clearanceMm = rand() < 0.1 ? null : Math.floor(rand() * 10_000) - 500;
      const relation = relations[Math.floor(rand() * relations.length)]!;
      const h1 = 1000 + Math.floor(rand() * 5000);
      const h2 = h1 + 1 + Math.floor(rand() * 2000);
      const reviewMarginMm = Math.floor(rand() * 500);
      const a = heightStatus({ clearanceMm, vehicleHeightMm: h1, relation, reviewMarginMm }).status;
      const b = heightStatus({ clearanceMm, vehicleHeightMm: h2, relation, reviewMarginMm }).status;
      expect(rank(b), JSON.stringify({ clearanceMm, relation, h1, h2, reviewMarginMm })).toBeLessThanOrEqual(
        rank(a),
      );
    }
  });

  it("reversing the route does not change which structures are found, or how they relate", () => {
    const rand = mulberry32(7856);
    for (let i = 0; i < 500; i++) {
      const cx = rand() * 400;
      const cy = rand() * 400;
      const angle = rand() * Math.PI;
      const len = 20 + rand() * 200;
      const structure: XY[] = [
        [cx, cy],
        [cx + Math.cos(angle) * len, cy + Math.sin(angle) * len],
      ];
      const route: XY[] = Array.from({ length: 2 + Math.floor(rand() * 6) }, () => [
        rand() * 500,
        rand() * 500,
      ]);
      const forward = relate(structure, route, [])
        .map((r) => r.relation)
        .sort();
      const backward = relate(structure, [...route].reverse(), [])
        .map((r) => r.relation)
        .sort();
      expect(backward, JSON.stringify({ structure, route })).toEqual(forward);
    }
  });
});
