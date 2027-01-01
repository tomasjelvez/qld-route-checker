import { describe, expect, it } from "vitest";
import {
  assembleResult,
  type HeightObservation,
  type SourceRef,
  type WeightObservation,
} from "@/domain/findings.ts";
import { nearestOnLine, type XY } from "@/domain/geometry.ts";
import { matchRestrictions } from "@/domain/osm-limits.ts";
import { findUnrecordedBridges, relate, type EvidenceWay } from "@/domain/relation.ts";

const deck: XY[] = [
  [0, 0],
  [60, 0],
];
const alongDeck: XY[] = [
  [-200, 1],
  [260, 1],
];
const way = (id: number, tags: Record<string, string>, xy: XY[]): EvidenceWay => ({ id, tags, xy });

describe("relation evidence tags", () => {
  it("does not treat bridge=no as a deck", () => {
    expect(
      relate(deck, alongDeck, [
        way(1, { bridge: "no" }, [
          [0, 0.5],
          [60, 0.5],
        ]),
      ])[0]!.relation,
    ).toBe("ambiguous");
  });

  it("treats layer=1 without a bridge tag as a deck", () => {
    expect(
      relate(deck, alongDeck, [
        way(2, { layer: "1" }, [
          [0, 0.5],
          [60, 0.5],
        ]),
      ])[0]!.relation,
    ).toBe("over");
  });

  it("treats layer=-1 without a tunnel tag as a lower road, but not tunnel=no", () => {
    expect(
      relate(deck, alongDeck, [
        way(3, { layer: "-1" }, [
          [30, -20],
          [30, 20],
        ]),
      ])[0]!.relation,
    ).toBe("over");
    expect(
      relate(deck, alongDeck, [
        way(4, { tunnel: "no" }, [
          [30, -20],
          [30, 20],
        ]),
      ])[0]!.relation,
    ).toBe("ambiguous");
  });
});

describe("unrecorded bridge details", () => {
  const route: XY[] = [
    [0, 0],
    [1000, 0],
  ];

  it("ignores a bridge that crosses the route at a shallow angle", () => {
    const t = Math.tan((20 * Math.PI) / 180);
    expect(
      findUnrecordedBridges(
        route,
        [
          way(5, { bridge: "yes" }, [
            [400, -100 * t],
            [600, 100 * t],
          ]),
        ],
        [],
      ),
    ).toEqual([]);
  });

  it("names an unnamed bridge by ref, road type or railway, and orders ways at the same point by id", () => {
    const found = findUnrecordedBridges(
      route,
      [
        way(9, { railway: "rail", bridge: "yes" }, [
          [500, -20],
          [500, 20],
        ]),
        way(8, { highway: "footway", bridge: "yes" }, [
          [500, -20],
          [500, 20],
        ]),
        way(7, { ref: "M1", bridge: "yes" }, [
          [510, -20],
          [510, 20],
        ]),
      ],
      [],
    );
    expect(found[0]!.osmWays).toEqual([7, 8, 9]);
    expect(found[0]!.names).toEqual(["M1", "Unnamed footway bridge", "Unnamed railway bridge"]);
  });
});

describe("restriction matching details", () => {
  const route: XY[] = [
    [0, 0],
    [1000, 0],
  ];

  it("does not apply a long way that the route only touches for a few metres", () => {
    const touching: XY[] = [
      [990, 0],
      [1000, 0],
      [1000, 300],
    ];
    expect(matchRestrictions(route, [{ id: 1, xy: touching }])).toEqual([]);
  });

  it("orders restrictions at the same position by id", () => {
    const hits = matchRestrictions(route, [
      { id: 2, xy: [[500, 0]] },
      { id: 1, xy: [[500, 0]] },
    ]);
    expect(hits.map((h) => h.id)).toEqual([1, 2]);
  });
});

describe("geometry", () => {
  it("measures the distance to a one-point line", () => {
    expect(nearestOnLine([3, 4], [[0, 0]])).toMatchObject({ distance: 5, alongM: 0 });
  });
});

describe("assembleResult details", () => {
  const src = (recordId: string, kind: SourceRef["kind"]): SourceRef => ({
    kind,
    dataset: "synthetic",
    recordId,
    url: `https://example.invalid/${recordId}`,
    recordDate: null,
    fetchedAt: "2027-01-01T00:00:00.000Z",
    licence: "synthetic",
    rawValue: null,
  });
  const base = { routeLengthM: 3000, vehicle: { heightMm: 4300, massKg: 60_000 }, reviewMarginMm: 200 };
  const obs = (
    o: Partial<HeightObservation> & Pick<HeightObservation, "alongM" | "origin">,
  ): HeightObservation => ({
    groupKey: null,
    name: "synthetic",
    relation: "under",
    relationReason: "synthetic relation.",
    clearanceMm: null,
    source: src(
      `${o.origin}-${o.alongM}-${o.groupKey ?? ""}-${o.clearanceMm ?? ""}`,
      o.origin === "tmr" ? "tmr_structure" : "osm_restriction",
    ),
    ...o,
  });

  it("attaches an OSM value to the nearest of two official structures", () => {
    const res = assembleResult({
      ...base,
      weight: [],
      height: [
        obs({ origin: "tmr", alongM: 1000, groupKey: "a", clearanceMm: 5000 }),
        obs({ origin: "tmr", alongM: 1040, groupKey: "b", clearanceMm: 5000 }),
        obs({ origin: "osm_value", alongM: 1035, clearanceMm: 4400 }),
      ],
    });
    const b = res.findings.find((f) => f.sources.some((s) => s.recordId.includes("-b-")))!;
    expect(b.status).toBe("review");
    expect(res.findings.filter((f) => f.status === "no_known_conflict")).toHaveLength(1);
  });

  it("picks the lowest value when several members share the worst status", () => {
    const res = assembleResult({
      ...base,
      weight: [],
      height: [
        obs({ origin: "tmr", alongM: 500, groupKey: "a", clearanceMm: null }),
        obs({ origin: "tmr", alongM: 510, groupKey: "a", clearanceMm: 4000 }),
        obs({ origin: "tmr", alongM: 520, groupKey: "a", clearanceMm: 3800 }),
      ],
    });
    expect(res.findings[0]).toMatchObject({ status: "conflict", limit: { value: 3.8, unit: "m" } });
  });

  it("merges weight limits at one place and keeps the lowest", () => {
    const w = (
      alongM: number,
      limitKg: number | null,
      parse: WeightObservation["parse"],
    ): WeightObservation => ({
      name: "synthetic bridge",
      alongM,
      relation: "under",
      parse,
      limitKg,
      source: src(`w-${alongM}-${limitKg}`, "osm_restriction"),
    });
    const res = assembleResult({
      ...base,
      height: [],
      weight: [w(800, 66_000, "value"), w(810, 42_500, "value"), w(815, null, "invalid")],
    });
    expect(res.findings).toHaveLength(1);
    expect(res.findings[0]).toMatchObject({
      status: "review",
      limit: { value: 42.5, unit: "t" },
      marginT: -17.5,
    });
  });

  it("keeps an OSM value near a structure the route passes over as its own finding", () => {
    const res = assembleResult({
      ...base,
      weight: [],
      height: [
        obs({ origin: "tmr", alongM: 1000, groupKey: "a", clearanceMm: 3600, relation: "over" }),
        obs({ origin: "osm_value", alongM: 1010, clearanceMm: 4000 }),
      ],
    });
    expect(res.excluded).toHaveLength(1);
    expect(res.findings).toHaveLength(1);
    expect(res.findings[0]!.status).toBe("conflict");
  });
});
