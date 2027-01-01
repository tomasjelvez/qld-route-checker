// Planar geometry in metres (EPSG:7856). No projection happens here.
export type XY = [number, number];

const at = (line: XY[], i: number): XY => line[i]!;

export function cumulativeLengths(line: XY[]): number[] {
  const cum = [0];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [at(line, i - 1), at(line, i)];
    cum.push(cum[i - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  return cum;
}

// Undirected axis of a segment, in [0, 180).
export function axis(a: XY, b: XY): number {
  const deg = (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI;
  return ((deg % 180) + 180) % 180;
}

export function axisDifference(a: number, b: number): number {
  const d = Math.abs(a - b) % 180;
  return d > 90 ? 180 - d : d;
}

export function lineAxis(line: XY[]): number {
  return axis(at(line, 0), at(line, line.length - 1));
}

function segmentDistance(p: XY, a: XY, b: XY): { distance: number; t: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return { distance: Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy)), t };
}

export type Nearest = { distance: number; segmentIndex: number; alongM: number; segmentAxis: number };

// Nearest approach of p to a polyline, with the distance travelled along it.
export function nearestOnLine(p: XY, line: XY[], cum: number[] = cumulativeLengths(line)): Nearest {
  if (line.length === 1) {
    const only = at(line, 0);
    return {
      distance: Math.hypot(p[0] - only[0], p[1] - only[1]),
      segmentIndex: 0,
      alongM: 0,
      segmentAxis: 0,
    };
  }
  let best: Nearest = { distance: Infinity, segmentIndex: 0, alongM: 0, segmentAxis: 0 };
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [at(line, i - 1), at(line, i)];
    const { distance, t } = segmentDistance(p, a, b);
    if (distance < best.distance) {
      best = {
        distance,
        segmentIndex: i - 1,
        alongM: cum[i - 1]! + t * (cum[i]! - cum[i - 1]!),
        segmentAxis: axis(a, b),
      };
    }
  }
  return best;
}

export type Crossing = { angle: number; point: XY; indexA: number; indexB: number };

// Every point where segments of a and b intersect, with the crossing angle.
export function crossings(a: XY[], b: XY[]): Crossing[] {
  const out: Crossing[] = [];
  for (let i = 1; i < a.length; i++) {
    for (let j = 1; j < b.length; j++) {
      const [p, q, r, s] = [at(a, i - 1), at(a, i), at(b, j - 1), at(b, j)];
      const den = (q[0] - p[0]) * (s[1] - r[1]) - (q[1] - p[1]) * (s[0] - r[0]);
      if (den === 0) continue;
      const t = ((r[0] - p[0]) * (s[1] - r[1]) - (r[1] - p[1]) * (s[0] - r[0])) / den;
      const u = ((r[0] - p[0]) * (q[1] - p[1]) - (r[1] - p[1]) * (q[0] - p[0])) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
        out.push({
          angle: axisDifference(axis(p, q), axis(r, s)),
          point: [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])],
          indexA: i - 1,
          indexB: j - 1,
        });
      }
    }
  }
  return out;
}

// Minimum distance between two polylines.
export function lineToLineDistance(a: XY[], b: XY[]): number {
  if (crossings(a, b).length > 0) return 0;
  let best = Infinity;
  const cumB = cumulativeLengths(b);
  const cumA = cumulativeLengths(a);
  for (const p of a) best = Math.min(best, nearestOnLine(p, b, cumB).distance);
  for (const p of b) best = Math.min(best, nearestOnLine(p, a, cumA).distance);
  return best;
}

// Points every stepM along a line, each with the axis of its segment.
export function densify(line: XY[], stepM: number): { p: XY; axis: number }[] {
  if (line.length === 1) return [{ p: at(line, 0), axis: 0 }];
  const out: { p: XY; axis: number }[] = [];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [at(line, i - 1), at(line, i)];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / stepM));
    const ax = axis(a, b);
    for (let k = 0; k < n; k++)
      out.push({ p: [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n], axis: ax });
  }
  out.push({
    p: at(line, line.length - 1),
    axis: axis(at(line, line.length - 2), at(line, line.length - 1)),
  });
  return out;
}

// Distance from segment i of the line to another polyline.
export function segmentToLineDistance(a: XY, b: XY, other: XY[]): number {
  return lineToLineDistance([a, b], other);
}

export type Box = { minX: number; minY: number; maxX: number; maxY: number };

export function boxOf(line: XY[], padM = 0): Box {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of line) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX: minX - padM, minY: minY - padM, maxX: maxX + padM, maxY: maxY + padM };
}

// Whether segment a-b can come within the box (cheap prefilter before exact distances).
export function segmentTouchesBox(a: XY, b: XY, box: Box): boolean {
  return (
    Math.max(a[0], b[0]) >= box.minX &&
    Math.min(a[0], b[0]) <= box.maxX &&
    Math.max(a[1], b[1]) >= box.minY &&
    Math.min(a[1], b[1]) <= box.maxY
  );
}
