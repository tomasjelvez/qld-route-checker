// Loads the saved real samples (Phase 0 + tests/fixtures) into the database, without calling any
// live service. Used by CI before the end-to-end tests. For live data use `pnpm ingest`.
import { getPool } from "../src/db/pool.ts";
import { runIngest } from "../src/ingest/run.ts";
import { fakeFetch, realSamples } from "../tests/helpers/fake-services.ts";

const pool = getPool();
try {
  const report = await runIngest(pool, {
    http: { fetch: fakeFetch(realSamples()).fetch, retryDelayMs: 0 },
    overpassPauseMs: 0,
  });
  console.log(
    `Loaded saved samples (run ${report.runId}): ${report.tmr.map((t) => `layer ${t.layer} ${t.loaded}`).join(", ")}`,
  );
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
