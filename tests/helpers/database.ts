import { randomBytes } from "node:crypto";
import pg from "pg";
import { createPool } from "@/db/pool.ts";

// Integration tests need a real PostGIS server. They fail, never skip, when it is missing.
export function adminUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to a PostGIS server (see README: pnpm db:up)");
  return url;
}

// Creates a new empty database on the configured server; drop() removes it.
export async function createEmptyDatabase(): Promise<{
  url: string;
  pool: pg.Pool;
  drop: () => Promise<void>;
}> {
  const name = `qrc_test_${randomBytes(6).toString("hex")}`;
  const admin = new pg.Client({ connectionString: adminUrl() });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();

  const url = new URL(adminUrl());
  url.pathname = `/${name}`;
  const pool = createPool(url.toString());
  return {
    url: url.toString(),
    pool,
    drop: async () => {
      await pool.end();
      const c = new pg.Client({ connectionString: adminUrl() });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await c.end();
    },
  };
}
