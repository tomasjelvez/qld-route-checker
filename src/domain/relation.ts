import {
  axisDifference,
  boxOf,
  crossings,
  cumulativeLengths,
  densify,
  lineAxis,
  lineToLineDistance,
  nearestOnLine,
  segmentToLineDistance,
  segmentTouchesBox,
  type XY,
} from "./geometry.ts";
import type { Relation } from "./height.ts";

export type EvidenceWay = { id: number; tags: Record<string, string>; xy: XY[] };

// Values approved after Phase 0 (docs/data-findings.md section 9).
export const RELATION_PARAMS = {
  candidateBufferM: 15,
  overlapToleranceM: 5,
  parallelAxisDeg: 20,
  overlapMinFraction: 0.6,
  crossingMinAngleDeg: 30,
  adjacentMinOffsetM: 5,
  osmDeckToleranceM: 4,
  // Two stretches of route near the same structure closer than this are one pass.
  passMergeGapM: 30,
};

export type RelationResult = {
  relation: Relation;
  reason: string;
  alongRouteM: number;
  minDistanceM: number;
  overlapFraction: number;
  crossingAngleDeg: number | null;
  osmEvidence: number[];
};

const isElevated = (t: Record<string, string>) =>
  (t.bridge !== undefined && t.bridge !== "no") || Number(t.layer ?? 0) >= 1;
const isLowered = (t: Record<string, string>) =>
  (t.tunnel !== undefined && t.tunnel !== "no") || Number(t.layer ?? 0) <= -1;

const localAxis = (line: XY[], p: XY) => nearestOnLine(p, line).segmentAxis;

// Index ranges [from, to] of route segments that come within the buffer, one per pass.
// Gaps are measured along the route between the parts that are actually near the structure.
function passes(structure: XY[], route: XY[], cum: number[], bufferM: number, mergeGapM: number) {
  const near: { index: number; startM: number; endM: number }[] = [];
  const box = boxOf(structure, bufferM);
  for (let i = 0; i < route.length - 1; i++) {
    const [a, b] = [route[i]!, route[i + 1]!];
    if (!segmentTouchesBox(a, b, box) || segmentToLineDistance(a, b, structure) > bufferM) continue;
    const length = cum[i + 1]! - cum[i]!;
    const steps = Math.max(1, Math.ceil(length)); // about 1 m resolution
    let startM = Infinity;
    let endM = -Infinity;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const p: XY = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (nearestOnLine(p, structure).distance <= bufferM + 1) {
        startM = Math.min(startM, cum[i]! + t * length);
        endM = Math.max(endM, cum[i]! + t * length);
      }
    }
    // A 1 m sample is always within 0.5 m of the segment's nearest point, so one matches.
    near.push({ index: i, startM, endM });
  }
  const runs: { from: number; to: number; endM: number }[] = [];
  for (const n of near) {
    const last = runs[runs.length - 1];
    if (last && n.startM - last.endM < mergeGapM) {
      last.to = n.index;
      last.endM = n.endM;
    } else {
      runs.push({ from: n.index, to: n.index, endM: n.endM });
    }
  }
  return runs;
}

// How the route relates to an official structure line, once per pass.
// Phase 0 finding: the line follows the deck (the road carried ON the structure).
export function relate(
  structure: XY[],
  route: XY[],
  osmNear: EvidenceWay[],
  params = RELATION_PARAMS,
): RelationResult[] {
  const cum = cumulativeLengths(route);
  return passes(structure, route, cum, params.candidateBufferM, params.passMergeGapM).map(({ from, to }) =>
    classifyPass(structure, route.slice(from, to + 2), cum.slice(from, to + 2), osmNear, params),
  );
}

function classifyPass(
  structure: XY[],
  route: XY[],
  cum: number[],
  osmNear: EvidenceWay[],
  params: typeof RELATION_PARAMS,
): RelationResult {
  const minDistanceM = lineToLineDistance(structure, route);
  const samples = densify(structure, 2);
  let overlapping = 0;
  for (const s of samples) {
    const n = nearestOnLine(s.p, route, cum);
    if (
      n.distance <= params.overlapToleranceM &&
      axisDifference(s.axis, n.segmentAxis) <= params.parallelAxisDeg
    ) {
      overlapping++;
    }
  }
  const overlapFraction = overlapping / samples.length;
  const mid = samples[Math.floor(samples.length / 2)]!.p;
  const base = { minDistanceM, overlapFraction, alongRouteM: nearestOnLine(mid, route, cum).alongM };
  const pct = `${Math.round(overlapFraction * 100)}%`;

  if (overlapFraction >= params.overlapMinFraction) {
    const deck = osmNear.filter(
      (w) =>
        isElevated(w.tags) &&
        lineToLineDistance(structure, w.xy) <= params.osmDeckToleranceM &&
        axisDifference(lineAxis(structure), localAxis(w.xy, mid)) <= params.parallelAxisDeg,
    );
    const lowered = osmNear.filter((w) => isLowered(w.tags) && crossings(structure, w.xy).length > 0);
    if (deck.length > 0) {
      return {
        ...base,
        relation: "over",
        crossingAngleDeg: null,
        osmEvidence: deck.map((w) => w.id),
        reason: `The route runs along the structure for ${pct} of its length, on an OpenStreetMap bridge deck (way ${deck.map((w) => w.id).join(", ")}).`,
      };
    }
    if (lowered.length > 0) {
      return {
        ...base,
        relation: "over",
        crossingAngleDeg: null,
        osmEvidence: lowered.map((w) => w.id),
        reason: `The route runs along the structure for ${pct} of its length; OpenStreetMap maps the road underneath as a tunnel or lower level (way ${lowered.map((w) => w.id).join(", ")}).`,
      };
    }
    return {
      ...base,
      relation: "ambiguous",
      crossingAngleDeg: null,
      osmEvidence: [],
      reason: `The route runs along the structure for ${pct} of its length, but no OpenStreetMap data confirms it is on top.`,
    };
  }

  const cross = crossings(structure, route);
  if (cross.length > 0) {
    const angle = Math.max(...cross.map((c) => c.angle));
    const alongs = cross.map((c) => nearestOnLine(c.point, route, cum).alongM);
    const alongRouteM = Math.min(...alongs);
    if (angle < params.crossingMinAngleDeg) {
      return {
        ...base,
        alongRouteM,
        relation: "ambiguous",
        crossingAngleDeg: angle,
        osmEvidence: [],
        reason: `The route crosses the structure line at a shallow ${Math.round(angle)}° angle.`,
      };
    }
    // Is the route itself elevated at a crossing? Then it may pass over the structure, not under it.
    const elevated = osmNear.filter((w) =>
      cross.some(
        (c) =>
          isElevated(w.tags) &&
          nearestOnLine(c.point, w.xy).distance <= params.osmDeckToleranceM &&
          axisDifference(localAxis(w.xy, c.point), nearestOnLine(c.point, route, cum).segmentAxis) <=
            params.parallelAxisDeg,
      ),
    );
    if (elevated.length > 0) {
      return {
        ...base,
        alongRouteM,
        relation: "ambiguous",
        crossingAngleDeg: angle,
        osmEvidence: elevated.map((w) => w.id),
        reason: `The route crosses the structure line at ${Math.round(angle)}°, but OpenStreetMap maps the route itself as elevated there (way ${elevated.map((w) => w.id).join(", ")}).`,
      };
    }
    return {
      ...base,
      alongRouteM,
      relation: "under",
      crossingAngleDeg: angle,
      osmEvidence: [],
      reason: `The route crosses the structure line at ${Math.round(angle)}° and is not mapped as elevated there.`,
    };
  }

  const parallel = axisDifference(lineAxis(structure), localAxis(route, mid)) <= params.parallelAxisDeg;
  if (parallel && minDistanceM >= params.adjacentMinOffsetM) {
    return {
      ...base,
      relation: "adjacent",
      crossingAngleDeg: null,
      osmEvidence: [],
      reason: `The route runs parallel ${minDistanceM.toFixed(1)} m from the structure line and never crosses it.`,
    };
  }
  return {
    ...base,
    relation: "ambiguous",
    crossingAngleDeg: null,
    osmEvidence: [],
    reason: `The route passes ${minDistanceM.toFixed(1)} m from the structure line without crossing or following it.`,
  };
}

export const UNRECORDED_PARAMS = {
  crossingMinAngleDeg: 30,
  officialRecordRadiusM: 30, // an official line this close to the crossing is its record
  groupAlongRouteM: 40, // OSM ways crossing this close along the route are one structure
};

export type UnrecordedBridge = {
  osmWays: number[];
  names: string[];
  relation: "under" | "ambiguous";
  alongRouteM: number;
  crossingAngleDeg: number;
  reason: string;
};

// OSM bridges crossing over the route where no official structure exists nearby (decision D3).
export function findUnrecordedBridges(
  route: XY[],
  bridges: EvidenceWay[],
  official: XY[][],
  params = UNRECORDED_PARAMS,
): UnrecordedBridge[] {
  const cum = cumulativeLengths(route);
  const hits: { way: EvidenceWay; point: XY; angle: number; along: number }[] = [];
  for (const w of bridges) {
    for (const c of crossings(w.xy, route)) {
      if (c.angle < params.crossingMinAngleDeg) continue;
      if (official.some((line) => nearestOnLine(c.point, line).distance <= params.officialRecordRadiusM))
        continue;
      hits.push({ way: w, point: c.point, angle: c.angle, along: nearestOnLine(c.point, route, cum).alongM });
    }
  }
  hits.sort((a, b) => a.along - b.along || a.way.id - b.way.id);

  const groups: (typeof hits)[] = [];
  for (const h of hits) {
    const last = groups[groups.length - 1];
    if (last && h.along - last[last.length - 1]!.along <= params.groupAlongRouteM) last.push(h);
    else groups.push([h]);
  }

  return groups.map((g) => {
    const first = g[0]!;
    // Checked at every crossing in the group so the result does not depend on route direction.
    const routeElevated = g.some((h) => {
      const routeAxis = nearestOnLine(h.point, route, cum).segmentAxis;
      return bridges.some(
        (w) =>
          !g.some((x) => x.way.id === w.id) &&
          nearestOnLine(h.point, w.xy).distance <= RELATION_PARAMS.osmDeckToleranceM &&
          axisDifference(localAxis(w.xy, h.point), routeAxis) <= RELATION_PARAMS.parallelAxisDeg,
      );
    });
    const ways = [...new Set(g.map((h) => h.way.id))].sort((a, b) => a - b);
    const names = [
      ...new Set(
        g.map(
          (h) =>
            h.way.tags.name ??
            h.way.tags.ref ??
            (h.way.tags.highway
              ? `Unnamed ${h.way.tags.highway.replace(/_/g, " ")} bridge`
              : "Unnamed railway bridge"),
        ),
      ),
    ].sort();
    const angle = Math.max(...g.map((h) => h.angle));
    return {
      osmWays: ways,
      names,
      relation: routeElevated ? "ambiguous" : "under",
      alongRouteM: first.along,
      crossingAngleDeg: angle,
      reason:
        `OpenStreetMap maps a bridge (${names.join(", ")}) crossing the route at ${Math.round(angle)}°, and no official ` +
        `clearance record exists within ${params.officialRecordRadiusM} m.` +
        (routeElevated ? " The route is also mapped as elevated here, so it may pass over it." : ""),
    };
  });
}
