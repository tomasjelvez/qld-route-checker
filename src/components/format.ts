import type { CheckResponse } from "@/api/schema.ts";
import { NO_KNOWN_CONFLICT_TEXT } from "@/domain/wording.ts";

export type Status = CheckResponse["overallStatus"];
export type FindingView = CheckResponse["findings"][number];
export type ExcludedView = CheckResponse["excluded"][number];

// Every status has text, an icon and a colour: never colour alone (plan section 5.2).
export const STATUS_UI: Record<Status, { label: string; icon: string; className: string; meaning: string }> =
  {
    conflict: {
      label: "Conflict",
      icon: "✕",
      className: "status-conflict",
      meaning: "The vehicle does not fit, or is over a recorded limit.",
    },
    review: {
      label: "Needs review",
      icon: "!",
      className: "status-review",
      meaning: "Small margin, or it is not clear whether the structure affects this route.",
    },
    no_data: {
      label: "No data",
      icon: "?",
      className: "status-no-data",
      meaning: "There is a structure on the route, but no usable value for it.",
    },
    no_known_conflict: {
      label: "No known conflict",
      icon: "○",
      className: "status-no-known-conflict",
      meaning: `${NO_KNOWN_CONFLICT_TEXT}.`,
    },
  };

const RELATION_TEXT: Record<FindingView["relation"], string> = {
  under: "The route passes under it",
  ambiguous: "It is not clear whether the route passes under it",
  over: "The route passes over it",
  adjacent: "The route passes beside it",
};
export const relationText = (r: FindingView["relation"]) => RELATION_TEXT[r];

const m = (v: number) => `${v.toFixed(1)} m`;
const t = (v: number) => `${v.toFixed(1)} t`;
const mm = (metres: number) => `${Math.round(metres * 1000)} mm`;

export function distanceText(metres: number): string {
  return metres < 1000
    ? `${Math.round(metres)} m from the start`
    : `${(metres / 1000).toFixed(1)} km from the start`;
}

// One line a person can read without knowing the internal status names.
export function findingHeadline(f: FindingView): string {
  if (f.check === "weight") {
    if (!f.limit) return "Weight limit mapped, but its value cannot be read";
    return f.status === "review"
      ? `Vehicle ${t(f.vehicle.value)} is over the mapped ${t(f.limit.value)} limit`
      : `Mapped weight limit ${t(f.limit.value)}, vehicle ${t(f.vehicle.value)}`;
  }
  if (!f.limit) return "Structure with no usable clearance value";
  const margin = f.marginM ?? f.limit.value - f.vehicle.value;
  switch (f.status) {
    case "conflict":
      return margin === 0
        ? `Clearance ${m(f.limit.value)} equals the vehicle height: no margin`
        : `Does not fit: ${m(f.limit.value)} clearance, vehicle ${m(f.vehicle.value)}`;
    case "review":
      if (f.relation === "ambiguous")
        return `Unclear if the route passes under: ${m(f.limit.value)} clearance`;
      // "Small" only below the default 200 mm review margin.
      return margin < 0.2
        ? `Small margin: ${mm(margin)} under a ${m(f.limit.value)} clearance`
        : `Needs review: ${m(f.limit.value)} clearance, margin ${mm(margin)}`;
    case "no_data":
      return `${m(f.limit.value)} mapped by OpenStreetMap only, no official record`;
    default:
      return `${m(f.limit.value)} clearance, margin ${mm(margin)}`;
  }
}

export function formatDate(iso: string | null): string {
  if (!iso) return "not given";
  return new Date(iso).toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Australia/Brisbane",
  });
}
