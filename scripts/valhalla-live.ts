// Manual check against the real public Valhalla server. Never run in CI.
// Usage: pnpm test:valhalla-live   (needs the local database with data from `pnpm ingest`)
import { createCheckHandler } from "../src/api/check-handler.ts";
import { checkResponseSchema } from "../src/api/schema.ts";
import { getPool } from "../src/db/pool.ts";
import { ValhallaProvider } from "../src/routing/valhalla.ts";

const pool = getPool();
try {
  // Clear the cached copy so the request really reaches the server.
  await pool.query("DELETE FROM route_cache WHERE provider = 'valhalla'");
  const handler = createCheckHandler({
    getPool: () => pool,
    providers: { valhalla: new ValhallaProvider({ pool }) },
  });
  const res = await handler(
    new Request("http://localhost/api/check", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "manual-live-test" },
      body: JSON.stringify({
        route: {
          type: "points",
          origin: [153.19829, -27.69615],
          destination: [153.19103, -27.69388],
          profile: "truck",
        },
        vehicle: { heightM: 4.3, widthM: 2.5, lengthM: 26, massT: 60 },
      }),
    }),
  );
  const json: unknown = await res.json();
  if (res.status !== 200) throw new Error(`HTTP ${res.status}: ${JSON.stringify(json)}`);
  const body = checkResponseSchema.parse(json);
  console.log(
    `OK: live Valhalla route, ${body.route.geometry.coordinates.length} points, ${body.route.distanceM} m, overall ${body.overallStatus}, ` +
      `${body.findings.length} findings, ${body.excluded.length} excluded. Response matches the contract.`,
  );
} catch (err) {
  console.error("Live Valhalla check failed:", err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
