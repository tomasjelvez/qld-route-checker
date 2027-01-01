import { test } from "node:test";
import assert from "node:assert/strict";
import type { XY } from "../src/geo.ts";
import { ambiguousMarginNote, cumulativeLengths, findUnrecordedBridges, type OsmWay } from "../src/rules.ts";

test("an ambiguous low structure says the vehicle would not fit", () => {
  assert.match(ambiguousMarginNote(3600, 4300), /would not fit \(margin -700 mm\)/);
  assert.match(ambiguousMarginNote(4300, 4300), /would not fit \(margin 0 mm\)/);
  assert.match(ambiguousMarginNote(6000, 4300), /margin 1700 mm/);
  assert.match(ambiguousMarginNote(null, 4300), /no usable published clearance/);
});

// Synthetic geometry: a straight east-west route and a north-south bridge crossing it at x = 500.
const synthetic_route: XY[] = [[0, 0], [1000, 0]];
const synthetic_bridge: OsmWay = { id: 1, tags: { highway: "secondary", bridge: "yes", layer: "1" }, xy: [[500, -20], [500, 20]] };

test("synthetic: an OSM bridge over the route with no official line nearby gives one finding", () => {
  const found = findUnrecordedBridges(synthetic_route, cumulativeLengths(synthetic_route), [synthetic_bridge], []);
  assert.equal(found.length, 1);
  assert.equal(found[0].relation, "under");
  assert.equal(Math.round(found[0].alongRouteM), 500);
});

test("synthetic: an official line within 30 m of the crossing suppresses the OSM finding", () => {
  const synthetic_official: XY[][] = [[[510, -15], [510, 15]]];
  const found = findUnrecordedBridges(synthetic_route, cumulativeLengths(synthetic_route), [synthetic_bridge], synthetic_official);
  assert.equal(found.length, 0);
});

test("synthetic: a bridge the route runs along (its own deck) is not reported", () => {
  const synthetic_deck: OsmWay = { id: 2, tags: { highway: "motorway", bridge: "yes" }, xy: [[400, 1], [600, 1]] };
  const found = findUnrecordedBridges(synthetic_route, cumulativeLengths(synthetic_route), [synthetic_deck], []);
  assert.equal(found.length, 0);
});

test("synthetic: if the route is itself on a bridge at the crossing, the relation is ambiguous", () => {
  const synthetic_route_deck: OsmWay = { id: 3, tags: { highway: "motorway", bridge: "yes", layer: "2" }, xy: [[450, 0], [550, 0]] };
  const found = findUnrecordedBridges(
    synthetic_route,
    cumulativeLengths(synthetic_route),
    [synthetic_bridge, synthetic_route_deck],
    [],
  );
  assert.equal(found.length, 1);
  assert.equal(found[0].relation, "ambiguous");
});
