// Candidate rules under evaluation in Phase 0. They will move to src/domain/ in Phase 3.
import {
  axis,
  axisDifference,
  cumulativeLengths,
  lineAxis,
  lineLength,
  lineToLineDistance,
  nearestOnLine,
  type XY,
} from "./geo.ts";

export type Status = "conflict" | "review" | "no_data" | "no_known_conflict";
export type Relation = "under" | "over" | "adjacent" | "ambiguous";

// Plan section 5.3, evaluated in order. Integers in millimetres.
export function heightStatus(
  clearanceMm: number | null,
  vehicleHeightMm: number,
  relation: Relation,
  reviewMarginMm: number,
): Status {
  if (clearanceMm === null || clearanceMm <= 0) return "no_data";
  if (relation === "ambiguous") return "review";
  const margin = clearanceMm - vehicleHeightMm;
  if (margin <= 0) return "conflict";
  if (margin < reviewMarginMm) return "review";
  return "no_known_conflict";
}

export function metresToMm(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return Math.round(value * 1000);
}

export type OsmWay = { id: number; tags: Record<string, string>; xy: XY[] };

const isElevated = (t: Record<string, string>) =>
  (t.bridge !== undefined && t.bridge !== "no") || Number(t.layer ?? 0) >= 1;
const isLowered = (t: Record<string, string>) =>
  (t.tunnel !== undefined && t.tunnel !== "no") || Number(t.layer ?? 0) <= -1;

function densify(line: XY[], stepM: number): { p: XY; axis: number }[] {
  const out: { p: XY; axis: number }[] = [];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(len / stepM));
    const ax = axis(a, b);
    for (let k = 0; k < n; k++) {
      out.push({ p: [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n], axis: ax });
    }
  }
  out.push({ p: line[line.length - 1], axis: axis(line[line.length - 2], line[line.length - 1]) });
  return out;
}

export function crossings(s: XY[], r: XY[]): { angle: number; point: XY }[] {
  const res: { angle: number; point: XY }[] = [];
  for (let i = 1; i < s.length; i++) {
    for (let j = 1; j < r.length; j++) {
      const [a, b, c, d] = [s[i - 1], s[i], r[j - 1], r[j]];
      const den = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
      if (den === 0) continue;
      const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / den;
      const u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
        res.push({
          angle: axisDifference(axis(a, b), axis(c, d)),
          point: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])],
        });
      }
    }
  }
  return res;
}

export type RelationResult = {
  relation: Relation;
  reason: string;
  minDistanceM: number;
  overlapFraction: number;
  crossingAngleDeg: number | null;
  alongRouteM: number;
  osmEvidence: number[];
};

export const RELATION_PARAMS = {
  candidateBufferM: 15,
  overlapToleranceM: 5,
  parallelAxisDeg: 20,
  overlapMinFraction: 0.6,
  crossingMinAngleDeg: 30,
  adjacentMinOffsetM: 5,
  osmDeckToleranceM: 4,
};

// Infers how a route relates to a TMR structure line. Finding from Phase 0: the TMR line follows
// the deck (the road carried ON the structure); the clearance applies to traffic passing under it.
export function classifyRelation(
  structure: XY[],
  route: XY[],
  routeCum: number[],
  osmNear: OsmWay[],
  params = RELATION_PARAMS,
): RelationResult | null {
  const minDistanceM = lineToLineDistance(structure, route);
  if (minDistanceM > params.candidateBufferM) return null;

  const samples = densify(structure, 2);
  let overlapping = 0;
  for (const s of samples) {
    const n = nearestOnLine(s.p, route, routeCum);
    if (n.distance <= params.overlapToleranceM && axisDifference(s.axis, n.segmentAxis) <= params.parallelAxisDeg) {
      overlapping++;
    }
  }
  const overlapFraction = overlapping / samples.length;
  const mid = samples[Math.floor(samples.length / 2)].p;
  const alongRouteM = nearestOnLine(mid, route, routeCum).alongM;
  const base = { minDistanceM, overlapFraction, alongRouteM };

  if (overlapFraction >= params.overlapMinFraction) {
    const deck = osmNear.filter(
      (w) =>
        isElevated(w.tags) &&
        lineToLineDistance(structure, w.xy) <= params.osmDeckToleranceM &&
        axisDifference(lineAxis(structure), localAxis(w.xy, mid)) <= params.parallelAxisDeg,
    );
    const lowered = osmNear.filter((w) => isLowered(w.tags) && crossings(structure, w.xy).length > 0);
    if (deck.length > 0 || lowered.length > 0) {
      return {
        ...base,
        relation: "over",
        crossingAngleDeg: null,
        osmEvidence: [...deck, ...lowered].map((w) => w.id),
        reason:
          `Route runs along the structure line for ${(overlapFraction * 100).toFixed(0)}% of its length; ` +
          (deck.length > 0
            ? `OSM maps a bridge deck there (way ${deck.map((w) => w.id).join(", ")}).`
            : `OSM maps the crossing road as a tunnel/lower layer (way ${lowered.map((w) => w.id).join(", ")}).`),
      };
    }
    return {
      ...base,
      relation: "ambiguous",
      crossingAngleDeg: null,
      osmEvidence: [],
      reason: "Route runs along the structure line but no OSM deck or lower road confirms it is on top.",
    };
  }

  const cross = crossings(structure, route);
  if (cross.length > 0) {
    const angle = Math.max(...cross.map((c) => c.angle));
    const at = cross[0].point;
    const alongAtCrossing = nearestOnLine(at, route, routeCum).alongM;
    if (angle >= params.crossingMinAngleDeg) {
      // Is the route itself on an elevated way at the crossing? Then it may pass over, not under.
      const routeAxis = nearestOnLine(at, route, routeCum).segmentAxis;
      const elevatedRoute = osmNear.filter(
        (w) =>
          isElevated(w.tags) &&
          nearestOnLine(at, w.xy).distance <= params.osmDeckToleranceM &&
          axisDifference(localAxis(w.xy, at), routeAxis) <= params.parallelAxisDeg,
      );
      if (elevatedRoute.length > 0) {
        return {
          ...base,
          alongRouteM: alongAtCrossing,
          relation: "ambiguous",
          crossingAngleDeg: angle,
          osmEvidence: elevatedRoute.map((w) => w.id),
          reason: `Route crosses the structure line at ${angle.toFixed(0)}° but OSM maps the route itself as elevated there (way ${elevatedRoute.map((w) => w.id).join(", ")}).`,
        };
      }
      return {
        ...base,
        alongRouteM: alongAtCrossing,
        relation: "under",
        crossingAngleDeg: angle,
        osmEvidence: [],
        reason: `Route crosses the structure line at ${angle.toFixed(0)}° and is not mapped as elevated there.`,
      };
    }
    return {
      ...base,
      alongRouteM: alongAtCrossing,
      relation: "ambiguous",
      crossingAngleDeg: angle,
      osmEvidence: [],
      reason: `Route crosses the structure line at a shallow ${angle.toFixed(0)}° angle.`,
    };
  }

  const parallel = axisDifference(lineAxis(structure), localAxis(route, mid)) <= params.parallelAxisDeg;
  if (parallel && minDistanceM >= params.adjacentMinOffsetM) {
    return {
      ...base,
      relation: "adjacent",
      crossingAngleDeg: null,
      osmEvidence: [],
      reason: `Route runs parallel ${minDistanceM.toFixed(1)} m from the structure line and never crosses it.`,
    };
  }
  return {
    ...base,
    relation: "ambiguous",
    crossingAngleDeg: null,
    osmEvidence: [],
    reason: `Route passes ${minDistanceM.toFixed(1)} m from the structure line without crossing or following it.`,
  };
}

// Appended to every ambiguous finding so a low structure is not hidden behind a generic "review".
export function ambiguousMarginNote(clearanceMm: number | null, vehicleHeightMm: number): string {
  if (clearanceMm === null || clearanceMm <= 0) return "There is no usable published clearance.";
  const margin = clearanceMm - vehicleHeightMm;
  const m = (clearanceMm / 1000).toFixed(1);
  if (margin <= 0) {
    return `Published clearance is ${m} m: the vehicle would not fit (margin ${margin} mm) if the route passes under it.`;
  }
  return `Published clearance is ${m} m: margin ${margin} mm if the route passes under it.`;
}

export type UnrecordedBridge = {
  osmWays: number[];
  names: string[];
  relation: "under" | "ambiguous";
  alongRouteM: number;
  crossingAngleDeg: number;
  nearestOfficialM: number;
  lonLatPoint: XY;
  reason: string;
};

export const UNRECORDED_PARAMS = {
  crossingMinAngleDeg: 30,
  // A TMR line closer than this to the crossing is taken as the official record for it.
  officialRecordRadiusM: 30,
  // OSM ways crossing within this distance along the route are one structure.
  groupAlongRouteM: 40,
};

// OSM bridges that cross over the route where no official structure line exists nearby.
// They have no clearance value, so the height rule always gives no_data.
export function findUnrecordedBridges(
  route: XY[],
  routeCum: number[],
  bridges: OsmWay[],
  official: XY[][],
  params = UNRECORDED_PARAMS,
): UnrecordedBridge[] {
  const hits: { way: OsmWay; point: XY; angle: number; along: number; nearest: number }[] = [];
  const [minX, minY, maxX, maxY] = bounds(route, params.officialRecordRadiusM);
  for (const w of bridges) {
    if (!w.xy.some((p) => p[0] >= minX && p[0] <= maxX && p[1] >= minY && p[1] <= maxY)) continue;
    for (const c of crossings(w.xy, route)) {
      if (c.angle < params.crossingMinAngleDeg) continue;
      const nearest = Math.min(...official.map((line) => nearestOnLine(c.point, line).distance));
      if (nearest <= params.officialRecordRadiusM) continue;
      hits.push({ way: w, point: c.point, angle: c.angle, along: nearestOnLine(c.point, route, routeCum).alongM, nearest });
    }
  }
  hits.sort((a, b) => a.along - b.along || a.way.id - b.way.id);

  const groups: (typeof hits)[] = [];
  for (const h of hits) {
    const last = groups[groups.length - 1];
    if (last && h.along - last[last.length - 1].along <= params.groupAlongRouteM) last.push(h);
    else groups.push([h]);
  }

  return groups.map((g) => {
    const first = g[0];
    const routeAxis = nearestOnLine(first.point, route, routeCum).segmentAxis;
    // The route itself on an elevated way here means it may pass over the OSM bridge, not under it.
    const routeElevated = bridges.some(
      (w) =>
        !g.some((h) => h.way.id === w.id) &&
        nearestOnLine(first.point, w.xy).distance <= RELATION_PARAMS.osmDeckToleranceM &&
        axisDifference(localAxis(w.xy, first.point), routeAxis) <= RELATION_PARAMS.parallelAxisDeg,
    );
    const ways = [...new Set(g.map((h) => h.way.id))];
    const names = [...new Set(g.map((h) => h.way.tags.name ?? h.way.tags.ref ?? h.way.tags.highway ?? `railway=${h.way.tags.railway}`))];
    return {
      osmWays: ways,
      names,
      relation: routeElevated ? "ambiguous" : "under",
      alongRouteM: first.along,
      crossingAngleDeg: Math.max(...g.map((h) => h.angle)),
      nearestOfficialM: Math.min(...g.map((h) => h.nearest)),
      lonLatPoint: first.point,
      reason:
        `OpenStreetMap maps a bridge (${names.join(", ")}; way ${ways.join(", ")}) crossing the route at ` +
        `${Math.round(Math.max(...g.map((h) => h.angle)))}°, and no official clearance record exists within ` +
        `${params.officialRecordRadiusM} m.` +
        (routeElevated ? " The route is also mapped as elevated here, so it may pass over it." : ""),
    };
  });
}

function bounds(line: XY[], pad: number): [number, number, number, number] {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of line) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return [minX - pad, minY - pad, maxX + pad, maxY + pad];
}

function localAxis(line: XY[], p: XY): number {
  const n = nearestOnLine(p, line);
  return n.segmentAxis;
}

export { cumulativeLengths, lineLength };
