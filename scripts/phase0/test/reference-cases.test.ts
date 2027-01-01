import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { REPO_ROOT } from "../src/config.ts";
import { loadOsmBridges, loadOsmWays, loadStructures, matchRoute } from "../src/analyze.ts";

type ReferenceCase = {
  id: string;
  routeId: string;
  vehicleHeightM: number;
  structure: { source: "tmr"; objectid: number; name: string } | { source: "osm"; osmWays: number[]; name: string };
  expected: { relation: string; status: string };
};

const cases = JSON.parse(
  await readFile(path.join(REPO_ROOT, "data/phase0/reference-cases.json"), "utf8"),
) as ReferenceCase[];
const { structures } = await loadStructures();
const osm = await loadOsmWays();
const bridges = await loadOsmBridges();
const routeCache = new Map<string, Awaited<ReturnType<typeof matchRoute>>>();

for (const c of cases) {
  test(`${c.id} ${c.structure.name}: ${c.expected.relation} -> ${c.expected.status}`, async () => {
    const key = `${c.routeId}@${c.vehicleHeightM}`;
    if (!routeCache.has(key)) routeCache.set(key, await matchRoute(c.routeId, structures, osm, bridges, c.vehicleHeightM));
    const s = c.structure;
    const finding = routeCache
      .get(key)!
      .findings.find((f) => (s.source === "tmr" ? f.objectid === s.objectid : f.osmWays.includes(s.osmWays[0])));
    assert.ok(finding, `${s.name} was not found as a candidate on ${c.routeId}`);
    assert.equal(finding.source, s.source);
    assert.equal(finding.relation, c.expected.relation, finding.reason);
    assert.equal(finding.status, c.expected.status, finding.reason);
  });
}

test("reference cases cover every case type the plan asks for", () => {
  const statuses = new Set(cases.map((c) => `${c.expected.relation}/${c.expected.status}`));
  for (const required of ["under/conflict", "under/review", "under/no_known_conflict", "under/no_data", "over/excluded", "adjacent/excluded", "ambiguous/review"]) {
    assert.ok(statuses.has(required), `missing ${required}`);
  }
});

test("RC12: an OSM bridge with no official record is reported, not dropped", () => {
  const c = cases.find((x) => x.id === "RC12")!;
  assert.equal(c.structure.source, "osm");
});
