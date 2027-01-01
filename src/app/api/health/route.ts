import { checkHealth, healthResponse } from "@/db/health.ts";
import { getPool } from "@/db/pool.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  let pool;
  try {
    pool = getPool();
  } catch {
    return healthResponse({ status: "error", checks: { app: "ok", database: "error", postgis: "error" } });
  }
  return healthResponse(await checkHealth(pool));
}
