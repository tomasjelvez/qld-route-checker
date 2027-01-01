import {
  axisDifference,
  boxOf,
  cumulativeLengths,
  densify,
  nearestOnLine,
  segmentTouchesBox,
  type XY,
} from "./geometry.ts";

// A mapped restriction: a way (2+ points) or a node (1 point), in metres.
export type RestrictionGeometry = { id: number; xy: XY[] };
// fromM..toM is the stretch of route on the restricted way (a single point for a node).
export type RestrictionHit = {
  id: number;
  relation: "under" | "ambiguous";
  alongRouteM: number;
  fromM: number;
  toM: number;
};

export const LIMIT_PARAMS = {
  toleranceM: 5,
  parallelAxisDeg: 20,
  minOverlapM: 20, // or half the way, whichever is shorter
  nodeOnRouteM: 1, // a node this close is on the route's own way
  passGapM: 50, // overlaps further apart along the route are separate passes
};

// Restrictions that apply to travel on the route: ways the route runs along, and nodes on it.
// A restricted way that only crosses the route (e.g. a weight-limited bridge above it) does not apply.
export function matchRestrictions(
  route: XY[],
  restrictions: RestrictionGeometry[],
  params = LIMIT_PARAMS,
): RestrictionHit[] {
  const cum = cumulativeLengths(route);
  const hits: RestrictionHit[] = [];
  for (const r of restrictions) {
    if (r.xy.length === 1) {
      const n = nearestOnLine(r.xy[0]!, route, cum);
      if (n.distance <= params.toleranceM) {
        hits.push({
          id: r.id,
          relation: n.distance <= params.nodeOnRouteM ? "under" : "ambiguous",
          alongRouteM: n.alongM,
          fromM: n.alongM,
          toM: n.alongM,
        });
      }
      continue;
    }
    const step = 2;
    const samples = densify(r.xy, step);
    const wayLength = (samples.length - 1) * step;
    // Every route segment counts, not only the nearest one, so a route that uses the same way twice
    // (out and back) gets both passes.
    const alongs: number[] = [];
    const box = boxOf(r.xy, params.toleranceM);
    const candidates: number[] = [];
    for (let i = 0; i < route.length - 1; i++)
      if (segmentTouchesBox(route[i]!, route[i + 1]!, box)) candidates.push(i);
    for (const s of samples) {
      for (const i of candidates) {
        const seg = [route[i]!, route[i + 1]!];
        const n = nearestOnLine(s.p, seg, [cum[i]!, cum[i + 1]!]);
        if (
          n.distance <= params.toleranceM &&
          axisDifference(s.axis, n.segmentAxis) <= params.parallelAxisDeg
        ) {
          alongs.push(n.alongM);
        }
      }
    }
    alongs.sort((a, b) => a - b);
    // Split into passes, then keep passes long enough to mean "the route travels on this way".
    const runs: number[][] = [];
    for (const a of alongs) {
      const last = runs[runs.length - 1];
      if (last && a - last[last.length - 1]! <= params.passGapM) last.push(a);
      else runs.push([a]);
    }
    const needed = Math.min(params.minOverlapM, wayLength / 2);
    for (const run of runs) {
      // Length of way covered, not number of matches: a sample can match two touching route segments.
      const overlap = Math.min(run[run.length - 1]! - run[0]! + step, wayLength + step);
      if (overlap < needed) continue;
      hits.push({
        id: r.id,
        relation: "under",
        alongRouteM: (run[0]! + run[run.length - 1]!) / 2,
        fromM: run[0]!,
        toM: run[run.length - 1]!,
      });
    }
  }
  return hits.sort((a, b) => a.alongRouteM - b.alongRouteM || a.id - b.id);
}
