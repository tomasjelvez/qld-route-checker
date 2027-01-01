import raw from "./scenarios.json" with { type: "json" };
import type { LonLat, Profile } from "./types.ts";

export type Scenario = {
  id: string;
  title: string;
  description: string;
  profile: Profile;
  origin: LonLat;
  destination: LonLat;
  distanceM: number;
  savedAt: string;
  source: string;
  coordinates: LonLat[];
};

export const SCENARIOS = raw as Scenario[];

export function findScenario(id: string): Scenario | undefined {
  return SCENARIOS.find((s) => s.id === id);
}
