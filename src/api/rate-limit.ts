import { createHash } from "node:crypto";
import type pg from "pg";

// Counts requests per client per minute in the database, so the limit holds across instances.
export async function hitRateLimit(
  pool: pg.Pool,
  clientKey: string,
  limitPerMinute: number,
): Promise<boolean> {
  const key = createHash("sha256").update(`qrc-rate:${clientKey}`).digest("hex").slice(0, 32);
  const { rows } = await pool.query<{ count: number }>(
    `INSERT INTO api_rate_limit (key, window_start, count) VALUES ($1, date_trunc('minute', now()), 1)
     ON CONFLICT (key, window_start) DO UPDATE SET count = api_rate_limit.count + 1
     RETURNING count`,
    [key],
  );
  // Old windows are only useful for a minute; clean up now and then.
  if (Math.random() < 0.02) {
    await pool.query("DELETE FROM api_rate_limit WHERE window_start < now() - interval '10 minutes'");
  }
  return rows[0]!.count <= limitPerMinute;
}

// Vercel and most proxies put the client first in x-forwarded-for.
export function clientKeyFrom(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip") || "unknown";
}
