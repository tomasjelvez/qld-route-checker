import { describe, expect, it } from "vitest";
import type { XY } from "@/domain/geometry.ts";
import { findUnrecordedBridges, relate, type EvidenceWay } from "@/domain/relation.ts";

// Synthetic geometry in metres. The structure line is a 60 m deck running east-west.
const synthetic_deck: XY[] = [
  [0, 0],
  [60, 0],
];
const way = (id: number, tags: Record<string, string>, xy: XY[]): EvidenceWay => ({ id, tags, xy });
const reversed = (line: XY[]): XY[] => [...line].reverse();

describe("relate (decision D1)", () => {
  it("under: the route crosses the deck line at a steep angle", () => {
    const route: XY[] = [
      [30, -200],
      [30, 200],
    ];
    const [r, ...rest] = relate(synthetic_deck, route, []);
    expect(rest).toEqual([]);
    expect(r).toMatchObject({ relation: "under" });
    expect(r!.crossingAngleDeg).toBeCloseTo(90);
    expect(r!.alongRouteM).toBeCloseTo(200);
  });

  it("over: the route runs along the deck and OSM maps a bridge there", () => {
    const route: XY[] = [
      [-200, 1],
      [260, 1],
    ];
    const osm = [
      way(11, { highway: "motorway", bridge: "yes", layer: "1" }, [
        [0, 0.5],
        [60, 0.5],
      ]),
    ];
    const [r] = relate(synthetic_deck, route, osm);
    expect(r).toMatchObject({ relation: "over", osmEvidence: [11] });
    expect(r!.reason).toMatch(/bridge deck/);
  });

  it("over: OSM maps the road underneath as a tunnel", () => {
    const route: XY[] = [
      [-200, 1],
      [260, 1],
    ];
    const osm = [
      way(12, { highway: "busway", tunnel: "yes", layer: "-1" }, [
        [30, -20],
        [30, 20],
      ]),
    ];
    expect(relate(synthetic_deck, route, osm)[0]).toMatchObject({ relation: "over", osmEvidence: [12] });
  });

  it("ambiguous: the route runs along the deck but OSM confirms nothing", () => {
    const route: XY[] = [
      [-200, 1],
      [260, 1],
    ];
    expect(relate(synthetic_deck, route, [])[0]).toMatchObject({ relation: "ambiguous" });
  });

  it("ambiguous: the route crosses the line but is itself mapped as elevated there", () => {
    const route: XY[] = [
      [30, -200],
      [30, 200],
    ];
    const osm = [
      way(13, { highway: "primary", bridge: "yes" }, [
        [30, -20],
        [30, 20],
      ]),
    ];
    expect(relate(synthetic_deck, route, osm)[0]).toMatchObject({ relation: "ambiguous", osmEvidence: [13] });
  });

  it("ambiguous: a shallow crossing", () => {
    const t = Math.tan((25 * Math.PI) / 180);
    const route: XY[] = [
      [-170, -200 * t],
      [230, 200 * t],
    ];
    const [r] = relate(synthetic_deck, route, []);
    expect(r).toMatchObject({ relation: "ambiguous" });
    expect(r!.reason).toMatch(/shallow/);
  });

  it("adjacent: parallel 10 m away and never crossing", () => {
    const route: XY[] = [
      [-200, 10],
      [260, 10],
    ];
    expect(relate(synthetic_deck, route, [])[0]).toMatchObject({ relation: "adjacent" });
  });

  it("ambiguous: within 15 m without crossing or following the line", () => {
    const route: XY[] = [
      [70, -200],
      [70, 200],
    ];
    expect(relate(synthetic_deck, route, [])[0]).toMatchObject({ relation: "ambiguous" });
  });

  it("no candidate beyond 15 m", () => {
    const route: XY[] = [
      [100, -200],
      [100, 200],
    ];
    expect(relate(synthetic_deck, route, [])).toEqual([]);
  });

  it("returns one result per pass when the route passes under the structure twice", () => {
    const route: XY[] = [
      [20, -200],
      [20, 200],
      [40, 200],
      [40, -200],
    ];
    const results = relate(synthetic_deck, route, []);
    expect(results.map((r) => r.relation)).toEqual(["under", "under"]);
    expect(results[0]!.alongRouteM).toBeCloseTo(200);
    expect(results[1]!.alongRouteM).toBeCloseTo(620);
  });

  it.each([
    [
      "under",
      [
        [30, -200],
        [30, 200],
      ],
    ],
    [
      "adjacent",
      [
        [-200, 10],
        [260, 10],
      ],
    ],
    [
      "ambiguous",
      [
        [-200, 1],
        [260, 1],
      ],
    ],
  ] as [string, XY[]][])("%s does not depend on the route direction", (relation, route) => {
    expect(relate(synthetic_deck, reversed(route), []).map((r) => r.relation)).toEqual([relation]);
  });
});

describe("findUnrecordedBridges (decision D3)", () => {
  const route: XY[] = [
    [0, 0],
    [1000, 0],
  ];
  const bridge = way(1, { highway: "secondary", bridge: "yes", layer: "1" }, [
    [500, -20],
    [500, 20],
  ]);

  it("reports an OSM bridge over the route with no official line nearby", () => {
    const found = findUnrecordedBridges(route, [bridge], []);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ relation: "under", osmWays: [1] });
    expect(found[0]!.alongRouteM).toBeCloseTo(500);
  });

  it("skips it when an official structure line is within 30 m", () => {
    expect(
      findUnrecordedBridges(
        route,
        [bridge],
        [
          [
            [510, -15],
            [510, 15],
          ],
        ],
      ),
    ).toEqual([]);
  });

  it("ignores the deck the route itself runs on", () => {
    const deck = way(2, { highway: "motorway", bridge: "yes" }, [
      [400, 1],
      [600, 1],
    ]);
    expect(findUnrecordedBridges(route, [deck], [])).toEqual([]);
  });

  it("marks it ambiguous when the route is elevated at the crossing", () => {
    const routeDeck = way(3, { highway: "motorway", bridge: "yes", layer: "2" }, [
      [450, 0],
      [550, 0],
    ]);
    expect(findUnrecordedBridges(route, [bridge, routeDeck], [])[0]).toMatchObject({ relation: "ambiguous" });
  });

  it("merges ways that cross within 40 m of each other into one structure", () => {
    const footway = way(4, { highway: "footway", bridge: "yes" }, [
      [520, -20],
      [520, 20],
    ]);
    const found = findUnrecordedBridges(route, [bridge, footway], []);
    expect(found).toHaveLength(1);
    expect(found[0]!.osmWays).toEqual([1, 4]);
  });
});
