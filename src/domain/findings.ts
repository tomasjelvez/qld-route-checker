import { heightStatus, metres, type Relation } from "./height.ts";
import { SEVERITY, worst, type Status } from "./status.ts";
import { weightStatus } from "./weight.ts";

export type SourceRef = {
  kind: "tmr_structure" | "osm_restriction" | "osm_bridge";
  dataset: string;
  recordId: string;
  url: string;
  recordDate: string | null;
  fetchedAt: string;
  licence: string;
  rawValue: string | null;
};

// One record seen near the route. TMR records of one structure share a groupKey (structure_id).
export type HeightObservation = {
  origin: "tmr" | "osm_value" | "osm_no_value";
  groupKey: string | null;
  name: string | null;
  alongM: number;
  relation: Relation;
  relationReason: string;
  clearanceMm: number | null;
  source: SourceRef;
  // Stretch of route a restricted way covers; a record without one sits at alongM.
  spanM?: [number, number];
};

export type WeightObservation = {
  name: string | null;
  alongM: number;
  relation: Relation;
  parse: "value" | "unknown" | "invalid";
  limitKg: number | null;
  source: SourceRef;
  spanM?: [number, number];
};

export type Quantity = { value: number; unit: "m" | "t" };

export type SourceDetail = SourceRef & {
  relation: Relation;
  status: Status | "excluded";
  value: Quantity | null;
  reason: string;
};

export type Finding = {
  id: string;
  status: Status;
  check: "height" | "weight";
  distanceAlongRouteM: number;
  structureName: string | null;
  relation: Relation;
  limit: Quantity | null;
  vehicle: Quantity;
  marginM: number | null;
  marginT: number | null;
  reason: string;
  source: SourceRef;
  sources: SourceDetail[];
};

export type Excluded = {
  id: string;
  check: "height";
  distanceAlongRouteM: number;
  structureName: string | null;
  relation: Relation;
  reason: string;
  source: SourceRef;
  sources: SourceDetail[];
};

export type Segment = { fromM: number; toM: number; status: Status };

export type CheckResultCore = {
  overallStatus: Status;
  summary: { conflict: number; review: number; noData: number };
  segments: Segment[];
  findings: Finding[];
  excluded: Excluded[];
};

export const FINDING_PARAMS = {
  sameStructurePassM: 100, // records of one structure_id this close along the route are one pass
  attachOsmM: 30, // OSM records this close to an official structure are evidence for it
  segmentMaxM: 500,
};

const round1 = (n: number) => Math.round(n * 10) / 10;
type Placed = { alongM: number; spanM?: [number, number] };
const byAlong = <T extends Placed>(a: T, b: T) => a.alongM - b.alongM;

// Distance along the route between two records, using their spans when they have one.
function gap(a: Placed, b: Placed): number {
  const [a0, a1] = a.spanM ?? [a.alongM, a.alongM];
  const [b0, b1] = b.spanM ?? [b.alongM, b.alongM];
  return Math.max(0, a0 - b1, b0 - a1);
}

function groupByDistance<T extends Placed>(items: T[], maxGapM: number, sameGroup?: (a: T, b: T) => boolean) {
  const groups: T[][] = [];
  for (const item of [...items].sort(byAlong)) {
    const group = groups.find((g) =>
      g.some((m) => gap(m, item) <= maxGapM && (sameGroup?.(m, item) ?? true)),
    );
    if (group) group.push(item);
    else groups.push([item]);
  }
  return groups;
}

function heightFinding(
  members: HeightObservation[],
  vehicleHeightMm: number,
  reviewMarginMm: number,
): Finding | Excluded {
  const evaluated = members.map((m) => ({
    m,
    r: heightStatus({
      clearanceMm: m.clearanceMm,
      vehicleHeightMm,
      relation: m.relation,
      reviewMarginMm,
      valueLabel: m.origin === "tmr" ? "Published clearance" : "OpenStreetMap height limit",
    }),
  }));
  const details: SourceDetail[] = evaluated.map(({ m, r }) => ({
    ...m.source,
    relation: m.relation,
    status: r.status,
    value: m.clearanceMm !== null && m.clearanceMm > 0 ? { value: m.clearanceMm / 1000, unit: "m" } : null,
    reason: `${r.reason} ${m.relationReason}`,
  }));
  // The structure is named and placed by its official record, else its OSM bridge, else the OSM limit.
  const rank = (m: HeightObservation) =>
    m.source.kind === "tmr_structure" ? 0 : m.source.kind === "osm_bridge" ? 1 : 2;
  const anchorRank = Math.min(...members.map(rank));
  const anchors = members.filter((m) => rank(m) === anchorRank);
  const alongM = Math.min(...anchors.map((m) => m.alongM));
  const first = anchors[0]!;
  // Stable across vehicle sizes and route direction: position plus the lowest record id.
  const id = `height-${Math.round(alongM)}-${members.map((m) => m.source.recordId).sort()[0]}`;
  const applicable = evaluated.filter((e) => e.r.status !== "excluded");

  if (applicable.length === 0) {
    return {
      id,
      check: "height",
      distanceAlongRouteM: Math.round(alongM),
      structureName: first.name,
      relation: first.relation,
      reason: `${evaluated[0]!.r.reason} ${first.relationReason}`,
      source: first.source,
      sources: details,
    };
  }

  // Official data is the basis. OSM values may make the result worse, never better (decision D13).
  const official = applicable.filter((e) => e.m.origin === "tmr");
  const osmValues = applicable.filter((e) => e.m.origin === "osm_value" && e.r.status !== "no_data");
  const officialStatus: Status = official.length
    ? worst(official.map((e) => e.r.status as Status))
    : "no_data";
  const status = worst([officialStatus, ...osmValues.map((e) => e.r.status as Status)]);

  const withValue = applicable.filter((e) => e.m.clearanceMm !== null && e.m.clearanceMm > 0);
  const tightest = withValue.sort((a, b) => a.m.clearanceMm! - b.m.clearanceMm!)[0];
  const deciding =
    applicable
      .filter((e) => e.r.status === status)
      .sort((a, b) => (a.m.clearanceMm ?? Infinity) - (b.m.clearanceMm ?? Infinity))[0] ?? applicable[0]!;

  const notes: string[] = [];
  if (official.length === 0) {
    notes.push(
      members.some((m) => m.origin === "osm_no_value")
        ? "There is no official clearance record for this structure."
        : "There is no official clearance record here; the limit comes from OpenStreetMap only.",
    );
  }
  const osmNumbers = [...new Set(osmValues.map((e) => metres(e.m.clearanceMm!)))];
  if (osmNumbers.length && official.length) {
    const officialNumbers = [
      ...new Set(
        official
          .filter((e) => e.m.clearanceMm !== null && e.m.clearanceMm > 0)
          .map((e) => metres(e.m.clearanceMm!)),
      ),
    ];
    const published = officialNumbers.length
      ? `The published clearance is ${officialNumbers.join(" / ")} m; `
      : "";
    notes.push(
      `${published}OpenStreetMap records ${osmNumbers.join(" / ")} m here, and the more restrictive value counts.`,
    );
  }
  if (
    status === "no_data" &&
    applicable.some((e) => e.m.origin === "osm_value" && e.r.status === "no_known_conflict")
  ) {
    notes.push("OpenStreetMap alone is not used to rule out a conflict.");
  }
  const decidingReason =
    status === "no_data" && deciding.m.origin !== "tmr" && official.length === 0
      ? ""
      : `${deciding.r.reason} `;

  return {
    id,
    status,
    check: "height",
    distanceAlongRouteM: Math.round(alongM),
    structureName: first.name,
    relation: applicable.some((e) => e.m.relation === "under") ? "under" : "ambiguous",
    limit: tightest ? { value: tightest.m.clearanceMm! / 1000, unit: "m" } : null,
    vehicle: { value: vehicleHeightMm / 1000, unit: "m" },
    marginM: tightest ? (tightest.m.clearanceMm! - vehicleHeightMm) / 1000 : null,
    marginT: null,
    reason:
      `${decidingReason}${deciding.m.relationReason}${notes.length ? ` ${notes.join(" ")}` : ""}`.trim(),
    source: (tightest ?? deciding).m.source,
    sources: details,
  };
}

function weightFinding(members: WeightObservation[], vehicleKg: number): Finding {
  const evaluated = members.map((m) => ({
    m,
    r: weightStatus({ parse: m.parse, limitKg: m.limitKg, vehicleKg }),
  }));
  const status = worst(evaluated.map((e) => e.r.status));
  const tightest = evaluated
    .filter((e) => e.m.limitKg !== null && e.m.parse === "value")
    .sort((a, b) => a.m.limitKg! - b.m.limitKg!)[0];
  const deciding = evaluated.find((e) => e.r.status === status)!;
  const alongM = Math.min(...members.map((m) => m.alongM));
  return {
    id: `weight-${Math.round(alongM)}-${members.map((m) => m.source.recordId).sort()[0]}`,
    status,
    check: "weight",
    distanceAlongRouteM: Math.round(alongM),
    structureName: deciding.m.name,
    relation: deciding.m.relation,
    limit: tightest ? { value: tightest.m.limitKg! / 1000, unit: "t" } : null,
    vehicle: { value: vehicleKg / 1000, unit: "t" },
    marginM: null,
    marginT: tightest ? (tightest.m.limitKg! - vehicleKg) / 1000 : null,
    reason: `${deciding.r.reason} Weight limits have partial coverage: they come from OpenStreetMap only.`,
    source: (tightest ?? deciding).m.source,
    sources: evaluated.map(({ m, r }) => ({
      ...m.source,
      relation: m.relation,
      status: r.status,
      value: m.limitKg !== null ? { value: m.limitKg / 1000, unit: "t" } : null,
      reason: r.reason,
    })),
  };
}

export function segmentsFor(
  routeLengthM: number,
  findings: Finding[],
  maxM = FINDING_PARAMS.segmentMaxM,
): Segment[] {
  const n = Math.max(1, Math.ceil(routeLengthM / maxM));
  const size = routeLengthM / n;
  return Array.from({ length: n }, (_, i) => {
    const fromM = i * size;
    const toM = i === n - 1 ? routeLengthM : (i + 1) * size;
    const inside = findings.filter(
      (f) =>
        f.distanceAlongRouteM >= fromM &&
        (f.distanceAlongRouteM < toM || (i === n - 1 && f.distanceAlongRouteM <= toM)),
    );
    return { fromM: round1(fromM), toM: round1(toM), status: worst(inside.map((f) => f.status)) };
  });
}

export function assembleResult(input: {
  routeLengthM: number;
  vehicle: { heightMm: number; massKg: number };
  reviewMarginMm: number;
  height: HeightObservation[];
  weight: WeightObservation[];
}): CheckResultCore {
  const { vehicle, reviewMarginMm } = input;
  const tmr = input.height.filter((o) => o.origin === "tmr");
  const osm = input.height.filter((o) => o.origin !== "tmr");

  const groups = groupByDistance(tmr, FINDING_PARAMS.sameStructurePassM, (a, b) => a.groupKey === b.groupKey);
  const applies = (g: HeightObservation[]) =>
    g.some((m) => m.relation === "under" || m.relation === "ambiguous");

  const loose: HeightObservation[] = [];
  for (const o of osm) {
    const target = groups
      .filter(applies)
      .map((g) => ({ g, gap: Math.min(...g.map((m) => gap(m, o))) }))
      .filter((x) => x.gap <= FINDING_PARAMS.attachOsmM)
      .sort((a, b) => a.gap - b.gap)[0];
    if (target) target.g.push(o);
    else loose.push(o);
  }
  groups.push(...groupByDistance(loose, FINDING_PARAMS.attachOsmM));

  const findings: Finding[] = [];
  const excluded: Excluded[] = [];
  for (const g of groups) {
    const f = heightFinding(g, vehicle.heightMm, reviewMarginMm);
    if ("status" in f) findings.push(f);
    else excluded.push(f);
  }
  for (const g of groupByDistance(input.weight, FINDING_PARAMS.attachOsmM))
    findings.push(weightFinding(g, vehicle.massKg));

  findings.sort(
    (a, b) =>
      SEVERITY[a.status] - SEVERITY[b.status] ||
      a.distanceAlongRouteM - b.distanceAlongRouteM ||
      a.id.localeCompare(b.id),
  );
  excluded.sort((a, b) => a.distanceAlongRouteM - b.distanceAlongRouteM || a.id.localeCompare(b.id));

  const count = (s: Status) => findings.filter((f) => f.status === s).length;
  return {
    overallStatus: worst(findings.map((f) => f.status)),
    summary: { conflict: count("conflict"), review: count("review"), noData: count("no_data") },
    segments: segmentsFor(input.routeLengthM, findings),
    findings,
    excluded,
  };
}
