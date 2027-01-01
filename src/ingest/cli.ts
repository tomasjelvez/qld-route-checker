import { getPool } from "../db/pool.ts";
import { runIngest } from "./run.ts";
import { verifyReferenceCases } from "./verify.ts";

const pool = getPool();
try {
  const report = await runIngest(pool, { log: (m) => console.log(m) });
  console.log(`\nIngest run ${report.runId} succeeded (fetched ${report.fetchedAt})`);
  console.table(
    report.tmr.map((t) => ({
      layer: t.layer,
      serviceCount: t.serviceCount,
      downloaded: t.downloaded,
      loaded: t.loaded,
      rejected: t.rejected.length,
      clearanceNotUsable: t.clearanceNotUsable.length,
    })),
  );
  const o = report.osm;
  console.log("OSM restrictions:", o.restrictions?.rowsLoaded, "rows", o.restrictions?.byStatus);
  console.log(
    "OSM restrictions not usable:",
    o.restrictions?.notUsable.length,
    "skipped:",
    o.restrictions?.skipped.length,
  );
  console.log("OSM way context:", o.wayContext?.rowsLoaded, "OSM bridges:", o.bridges?.rowsLoaded);
  for (const t of report.tmr)
    for (const r of t.rejected) console.log(`REJECTED layer ${t.layer}`, r.objectid, r.reasons);

  const refs = await verifyReferenceCases(pool);
  console.log("\nReference cases in the active data:");
  for (const r of refs) console.log(`  ${r.present ? "ok     " : "MISSING"} ${r.id} ${r.name}`);
  if (refs.some((r) => !r.present)) process.exitCode = 1;
  console.log("\nFull report: SELECT report FROM ingest_run WHERE id =", report.runId);
} catch (err) {
  console.error("Ingest failed; the previously active data is unchanged.");
  console.error(err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
