import type { Status } from "./status.ts";

export type WeightInput = {
  parse: "value" | "unknown" | "invalid";
  limitKg: number | null;
  vehicleKg: number;
};

export type WeightResult = { status: Status; marginKg: number | null; reason: string };

const tonnes = (kg: number) => `${(kg / 1000).toFixed(1)} t`;

// Plan section 5.4. OpenStreetMap maxweight only, so coverage is partial.
export function weightStatus({ parse, limitKg, vehicleKg }: WeightInput): WeightResult {
  if (parse !== "value" || limitKg === null || limitKg <= 0) {
    return {
      status: "no_data",
      marginKg: null,
      reason: "The weight limit mapped here cannot be read as a number.",
    };
  }
  const marginKg = limitKg - vehicleKg;
  if (marginKg < 0) {
    return {
      status: "review",
      marginKg,
      reason: `The vehicle (${tonnes(vehicleKg)}) is heavier than the mapped limit of ${tonnes(limitKg)}. The tag does not always say which vehicle combination the limit applies to, so check the signs.`,
    };
  }
  return {
    status: "no_known_conflict",
    marginKg,
    reason: `The vehicle (${tonnes(vehicleKg)}) is within the mapped limit of ${tonnes(limitKg)}.`,
  };
}
