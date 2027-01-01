import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";

const REFERENCE_CASES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../data/phase0/reference-cases.json",
);

type ReferenceCase = {
  id: string;
  structure:
    | { source: "tmr"; layer: number; objectid: number; name: string }
    | { source: "osm"; osmWays: number[]; name: string };
};

// Checks that every Phase 0 reference structure is in the currently active snapshots.
export async function verifyReferenceCases(pool: pg.Pool, file = REFERENCE_CASES) {
  const cases = JSON.parse(await readFile(file, "utf8")) as ReferenceCase[];
  const out: { id: string; name: string; present: boolean }[] = [];
  for (const c of cases) {
    const s = c.structure;
    const { rows } =
      s.source === "tmr"
        ? await pool.query(
            `SELECT 1 FROM structure st JOIN data_snapshot ds ON ds.id = st.snapshot_id AND ds.is_active
             WHERE st.source_layer = $1 AND st.source_object_id = $2`,
            [s.layer, s.objectid],
          )
        : await pool.query(
            `SELECT 1 FROM osm_bridge b JOIN data_snapshot ds ON ds.id = b.snapshot_id AND ds.is_active
             WHERE b.osm_id = $1`,
            [s.osmWays[0]],
          );
    out.push({ id: c.id, name: s.name, present: rows.length === 1 });
  }
  return out;
}
