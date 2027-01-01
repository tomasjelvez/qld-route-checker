import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkHealth, healthResponse } from "@/db/health.ts";
import { migrate } from "@/db/migrate.ts";
import { createPool } from "@/db/pool.ts";
import { createEmptyDatabase } from "../helpers/database.ts";

describe("/api/health", () => {
  let db: Awaited<ReturnType<typeof createEmptyDatabase>>;

  beforeAll(async () => {
    db = await createEmptyDatabase();
    await migrate(db.pool);
  });
  afterAll(async () => db.drop());

  it("returns 200 when the database and PostGIS work", async () => {
    const report = await checkHealth(db.pool);
    expect(report).toEqual({ status: "ok", checks: { app: "ok", database: "ok", postgis: "ok" } });
    const res = healthResponse(report);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 503 without internal details when the database is down", async () => {
    // Nothing listens on port 1, so the connection is refused.
    const down = createPool("postgres://qrc:secret-password@127.0.0.1:1/qrc");
    try {
      const report = await checkHealth(down);
      expect(report).toEqual({ status: "error", checks: { app: "ok", database: "error", postgis: "error" } });
      const res = healthResponse(report);
      expect(res.status).toBe(503);
      const body = await res.text();
      expect(body).not.toMatch(/secret-password|ECONNREFUSED|127\.0\.0\.1/);
    } finally {
      await down.end();
    }
  });

  it("reports PostGIS as failing when the extension is missing", async () => {
    const bare = await createEmptyDatabase();
    try {
      const report = await checkHealth(bare.pool);
      expect(report.checks).toEqual({ app: "ok", database: "ok", postgis: "error" });
      expect(healthResponse(report).status).toBe(503);
    } finally {
      await bare.drop();
    }
  });
});
