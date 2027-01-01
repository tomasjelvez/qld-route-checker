import proj4 from "proj4";

// GDA2020 / MGA zone 56. Definition from EPSG:7856.
proj4.defs("EPSG:7856", "+proj=utm +zone=56 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs");
const toMga = proj4("EPSG:4326", "EPSG:7856");

export type LonLat = [number, number];
export type XY = [number, number];

export function project([lon, lat]: LonLat): XY {
  const [x, y] = toMga.forward([lon, lat]);
  return [x, y];
}

export function unproject([x, y]: XY): LonLat {
  const [lon, lat] = toMga.inverse([x, y]);
  return [lon, lat];
}

// Valhalla shapes are encoded polylines with 6 decimal places.
export function decodePolyline6(encoded: string): LonLat[] {
  const coords: LonLat[] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const next = () => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    lat += next();
    lon += next();
    coords.push([lon / 1e6, lat / 1e6]);
  }
  return coords;
}

export function segmentDistance(p: XY, a: XY, b: XY): { distance: number; t: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  const cx = a[0] + t * dx;
  const cy = a[1] + t * dy;
  return { distance: Math.hypot(p[0] - cx, p[1] - cy), t };
}

export function lineLength(line: XY[]): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
  return total;
}

// Bearing of a segment as an undirected axis in [0, 180).
export function axis(a: XY, b: XY): number {
  const deg = (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI;
  return ((deg % 180) + 180) % 180;
}

export function axisDifference(a: number, b: number): number {
  const d = Math.abs(a - b) % 180;
  return d > 90 ? 180 - d : d;
}

// Overall axis of a line from its first to last vertex.
export function lineAxis(line: XY[]): number {
  return axis(line[0], line[line.length - 1]);
}

export type Nearest = { distance: number; segmentIndex: number; alongM: number; segmentAxis: number };

// Nearest approach of point p to a polyline, with distance travelled along the polyline.
export function nearestOnLine(p: XY, line: XY[], cumulative?: number[]): Nearest {
  const cum = cumulative ?? cumulativeLengths(line);
  let best: Nearest = { distance: Infinity, segmentIndex: -1, alongM: 0, segmentAxis: 0 };
  for (let i = 1; i < line.length; i++) {
    const { distance, t } = segmentDistance(p, line[i - 1], line[i]);
    if (distance < best.distance) {
      const segLen = cum[i] - cum[i - 1];
      best = { distance, segmentIndex: i - 1, alongM: cum[i - 1] + t * segLen, segmentAxis: axis(line[i - 1], line[i]) };
    }
  }
  return best;
}

export function cumulativeLengths(line: XY[]): number[] {
  const cum = [0];
  for (let i = 1; i < line.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  }
  return cum;
}

function segmentsIntersect(a: XY, b: XY, c: XY, d: XY): boolean {
  const cross = (o: XY, p: XY, q: XY) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

export function linesCross(l1: XY[], l2: XY[]): boolean {
  for (let i = 1; i < l1.length; i++) {
    for (let j = 1; j < l2.length; j++) {
      if (segmentsIntersect(l1[i - 1], l1[i], l2[j - 1], l2[j])) return true;
    }
  }
  return false;
}

// Minimum distance between two polylines (vertex-to-segment both ways; exact unless they cross).
export function lineToLineDistance(l1: XY[], l2: XY[]): number {
  if (linesCross(l1, l2)) return 0;
  let best = Infinity;
  for (const p of l1) best = Math.min(best, nearestOnLine(p, l2).distance);
  for (const p of l2) best = Math.min(best, nearestOnLine(p, l1).distance);
  return best;
}
