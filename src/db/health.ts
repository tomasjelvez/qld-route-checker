import type pg from "pg";

export type CheckStatus = "ok" | "error";

export type HealthReport = {
  status: CheckStatus;
  checks: { app: CheckStatus; database: CheckStatus; postgis: CheckStatus };
};

// Never includes error details: they can leak connection strings or internals.
export async function checkHealth(pool: pg.Pool): Promise<HealthReport> {
  let database: CheckStatus = "error";
  let postgis: CheckStatus = "error";
  try {
    await pool.query("SELECT 1");
    database = "ok";
    const { rows } = await pool.query<{ version: string | null }>(
      "SELECT extversion AS version FROM pg_extension WHERE extname = 'postgis'",
    );
    if (rows[0]?.version) {
      // Also prove PostGIS functions work, not just that the extension row exists.
      await pool.query("SELECT ST_Transform(ST_SetSRID(ST_MakePoint(153.0, -27.5), 4326), 7856)");
      postgis = "ok";
    }
  } catch {
    // Reported through the status fields.
  }
  const ok = database === "ok" && postgis === "ok";
  return { status: ok ? "ok" : "error", checks: { app: "ok", database, postgis } };
}

export function healthResponse(report: HealthReport): Response {
  return Response.json(report, {
    status: report.status === "ok" ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
