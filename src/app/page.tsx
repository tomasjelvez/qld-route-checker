import { runCheck } from "@/api/check-handler.ts";
import { RouteChecker, type ApiError } from "@/components/RouteChecker.tsx";
import { getPool } from "@/db/pool.ts";
import { SCENARIOS } from "@/routing/scenarios.ts";
import type { RouteProvider } from "@/routing/types.ts";

export const dynamic = "force-dynamic";

const FIRST_SCENARIO = "logan-river-car";
const DEFAULT_VEHICLE = { heightM: 4.3, widthM: 2.5, lengthM: 26, massT: 60 };

// The first render shows a real, already-checked scenario, so a finding is explained without clicking.
// Saved scenarios never call a routing service.
const noRouting: RouteProvider = {
  name: "none",
  route: () => Promise.reject(new Error("not used for saved scenarios")),
};

export default async function HomePage() {
  let initialResult = null;
  let initialError: ApiError | null = null;
  try {
    const outcome = await runCheck(
      getPool(),
      { valhalla: noRouting },
      {
        route: { type: "scenario", id: FIRST_SCENARIO },
        vehicle: DEFAULT_VEHICLE,
      },
    );
    if (outcome.ok) initialResult = outcome.body;
    else initialError = { code: outcome.code, message: outcome.message };
  } catch {
    initialError = { code: "DATA_UNAVAILABLE", message: "The reference data is not available right now." };
  }
  return (
    <RouteChecker
      scenarios={SCENARIOS.map(({ id, title, description, savedAt }) => ({
        id,
        title,
        description,
        savedAt,
      }))}
      initialScenarioId={FIRST_SCENARIO}
      initialResult={initialResult}
      initialError={initialError}
    />
  );
}
