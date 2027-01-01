import { describe, expect, it } from "vitest";
import type { XY } from "@/domain/geometry.ts";
import { matchRestrictions, type RestrictionGeometry } from "@/domain/osm-limits.ts";

const route: XY[] = [
  [0, 0],
  [1000, 0],
];
const r = (id: number, xy: XY[]): RestrictionGeometry => ({ id, xy });

describe("matchRestrictions", () => {
  it("applies a restricted way that the route travels along", () => {
    const hits = matchRestrictions(route, [
      r(1, [
        [300, 0.5],
        [400, 0.5],
      ]),
    ]);
    expect(hits).toEqual([
      {
        id: 1,
        relation: "under",
        alongRouteM: expect.closeTo(350, 0),
        fromM: expect.closeTo(300, 0),
        toM: expect.closeTo(400, 0),
      },
    ]);
  });

  it("applies a short restricted way (15 m) the route covers", () => {
    expect(
      matchRestrictions(route, [
        r(2, [
          [500, 0],
          [515, 0],
        ]),
      ]),
    ).toHaveLength(1);
  });

  it("does not apply a restricted way that only crosses the route", () => {
    expect(
      matchRestrictions(route, [
        r(3, [
          [500, -50],
          [500, 50],
        ]),
      ]),
    ).toEqual([]);
  });

  it("does not apply a parallel way 10 m away", () => {
    expect(
      matchRestrictions(route, [
        r(4, [
          [300, 10],
          [400, 10],
        ]),
      ]),
    ).toEqual([]);
  });

  it.each([
    [0.5, "under"],
    [3, "ambiguous"],
  ] as const)("applies a restriction node %d m from the route as %s", (offset, relation) => {
    expect(matchRestrictions(route, [r(5, [[600, offset]])])).toEqual([
      {
        id: 5,
        relation,
        alongRouteM: expect.closeTo(600, 0),
        fromM: expect.closeTo(600, 0),
        toM: expect.closeTo(600, 0),
      },
    ]);
  });

  it("ignores a restriction node 8 m away", () => {
    expect(matchRestrictions(route, [r(6, [[600, 8]])])).toEqual([]);
  });

  it("applies the same way once per pass on an out-and-back route", () => {
    const outAndBack: XY[] = [
      [0, 0],
      [1000, 0],
      [1000, 0.4],
      [0, 0.4],
    ];
    const hits = matchRestrictions(outAndBack, [
      r(7, [
        [300, 0.2],
        [400, 0.2],
      ]),
    ]);
    expect(hits.map((h) => Math.round(h.alongRouteM))).toEqual([350, 1650]);
  });
});
