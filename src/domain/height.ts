import type { Status } from "./status.ts";

export type Relation = "under" | "over" | "adjacent" | "ambiguous";

// A demo assumption, not a standard. Configurable per check.
export const DEFAULT_REVIEW_MARGIN_MM = 200;

export type HeightInput = {
  clearanceMm: number | null;
  vehicleHeightMm: number;
  relation: Relation;
  reviewMarginMm?: number;
  // What the value is called in the reason: official data or an OpenStreetMap tag.
  valueLabel?: string;
};

export type HeightResult = { status: Status | "excluded"; marginMm: number | null; reason: string };

export const metres = (mm: number) => (mm / 1000).toFixed(1);
const signed = (mm: number) => `${mm} mm`;

// Plan section 5.3, evaluated in order. All values are integer millimetres.
export function heightStatus({
  clearanceMm,
  vehicleHeightMm,
  relation,
  reviewMarginMm = DEFAULT_REVIEW_MARGIN_MM,
  valueLabel = "Published clearance",
}: HeightInput): HeightResult {
  if (relation === "over" || relation === "adjacent") {
    return {
      status: "excluded",
      marginMm: null,
      reason:
        relation === "over"
          ? "The route passes over this structure, not under it, so its clearance does not apply."
          : "The route runs beside this structure and does not pass under it.",
    };
  }
  if (clearanceMm === null || clearanceMm <= 0) {
    return {
      status: "no_data",
      marginMm: null,
      reason: "There is no usable published clearance for this structure.",
    };
  }
  const marginMm = clearanceMm - vehicleHeightMm;
  if (relation === "ambiguous") {
    const fit =
      marginMm <= 0
        ? `the vehicle would not fit (margin ${signed(marginMm)}) if the route passes under it`
        : `margin ${signed(marginMm)} if the route passes under it`;
    return {
      status: "review",
      marginMm,
      reason: `It is not clear whether the route passes under this structure. ${valueLabel} is ${metres(clearanceMm)} m: ${fit}.`,
    };
  }
  if (marginMm <= 0) {
    return {
      status: "conflict",
      marginMm,
      reason:
        marginMm === 0
          ? `${valueLabel} ${metres(clearanceMm)} m equals the vehicle height: no margin.`
          : `${valueLabel} ${metres(clearanceMm)} m is ${-marginMm} mm lower than the vehicle (${metres(vehicleHeightMm)} m).`,
    };
  }
  if (marginMm < reviewMarginMm) {
    return {
      status: "review",
      marginMm,
      reason: `${valueLabel} ${metres(clearanceMm)} m leaves a margin of ${signed(marginMm)}, less than the ${reviewMarginMm} mm review margin.`,
    };
  }
  return {
    status: "no_known_conflict",
    marginMm,
    reason: `${valueLabel} ${metres(clearanceMm)} m leaves a margin of ${signed(marginMm)}.`,
  };
}
