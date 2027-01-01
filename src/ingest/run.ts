import type pg from "pg";
import type { HttpOptions } from "./http.ts";
import { loadBundle, type LoadResult } from "./load.ts";
import {
  BRIDGES_QUERY,
  contextQuery,
  OSM_LICENCE,
  OVERPASS_URL,
  RESTRICTIONS_QUERY,
  runOverpass,
  transformRestrictions,
  transformWays,
} from "./osm.ts";
import { fetchTmrLayer, TMR_LAYERS, TMR_LICENCE, TMR_SERVICE, TMR_SOURCE, transformTmrLayer } from "./tmr.ts";

export type IngestOptions = {
  http?: HttpOptions;
  // Pause between Overpass queries (fair use). Tests set it to 0.
  overpassPauseMs?: number;
  log?: (message: string) => void;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type IngestReport = {
  runId: number;
  fetchedAt: string;
  status: "succeeded" | "failed";
  tmr: {
    layer: number;
    serviceCount: number;
    downloaded: number;
    loaded: number;
    rejected: { objectid: unknown; reasons: string[]; raw: unknown }[];
    clearanceNotUsable: number[];
  }[];
  osm: {
    restrictions?: {
      elements: number;
      rowsLoaded: number;
      byStatus: Record<string, number>;
      notUsable: unknown[];
      skipped: unknown[];
    };
    wayContext?: { elements: number; rowsLoaded: number; skipped: unknown[] };
    bridges?: { elements: number; rowsLoaded: number; skipped: unknown[] };
  };
  load?: LoadResult;
  error?: string;
};

// Downloads everything first, then loads it in one transaction. Nothing is written to the data
// tables unless every download and validation step succeeds. The run and its report are always stored.
export async function runIngest(pool: pg.Pool, options: IngestOptions = {}): Promise<IngestReport> {
  const { http = {}, overpassPauseMs = 2_000, log = () => undefined } = options;
  const { rows } = await pool.query<{ id: string }>("INSERT INTO ingest_run DEFAULT VALUES RETURNING id");
  const runId = Number(rows[0]!.id);
  const fetchedAt = new Date();
  const report: IngestReport = {
    runId,
    fetchedAt: fetchedAt.toISOString(),
    status: "failed",
    tmr: [],
    osm: {},
  };

  try {
    const tmrRows = [];
    for (const layer of TMR_LAYERS) {
      log(`TMR layer ${layer}...`);
      const features = await fetchTmrLayer(layer, http);
      const t = transformTmrLayer(layer, features);
      tmrRows.push(...t.rows);
      report.tmr.push({
        layer,
        serviceCount: t.expectedCount,
        downloaded: t.downloaded,
        loaded: t.rows.length,
        rejected: t.rejected.map(({ objectid, reasons, raw }) => ({ objectid, reasons, raw })),
        clearanceNotUsable: t.clearanceNotUsable,
      });
    }

    log("OSM restrictions...");
    const restrictionElements = await runOverpass(RESTRICTIONS_QUERY, http);
    const restrictions = transformRestrictions(restrictionElements);
    const byStatus: Record<string, number> = {};
    for (const r of restrictions.rows) {
      const k = `${r.kind}:${r.parse_status}`;
      byStatus[k] = (byStatus[k] ?? 0) + 1;
    }
    report.osm.restrictions = {
      elements: restrictionElements.length,
      rowsLoaded: restrictions.rows.length,
      byStatus,
      notUsable: restrictions.notUsable,
      skipped: restrictions.skipped,
    };

    await sleep(overpassPauseMs);
    log("OSM ways near structures...");
    const points = tmrRows.map((r) => {
      const p = (r.raw as { properties: { latitude: number; longitude: number } }).properties;
      return { lat: p.latitude, lon: p.longitude };
    });
    const contextQ = contextQuery(points);
    const contextElements = await runOverpass(contextQ, http);
    const context = transformWays(contextElements);
    report.osm.wayContext = {
      elements: contextElements.length,
      rowsLoaded: context.rows.length,
      skipped: context.skipped,
    };

    await sleep(overpassPauseMs);
    log("OSM bridges...");
    const bridgeElements = await runOverpass(BRIDGES_QUERY, http);
    const bridges = transformWays(bridgeElements);
    report.osm.bridges = {
      elements: bridgeElements.length,
      rowsLoaded: bridges.rows.length,
      skipped: bridges.skipped,
    };

    log("Loading...");
    report.load = await loadBundle(
      pool,
      {
        structures: {
          source: TMR_SOURCE,
          sourceUrl: TMR_SERVICE,
          licence: TMR_LICENCE,
          fetchedAt,
          rows: tmrRows,
        },
        restrictions: {
          source: "osm_restriction",
          sourceUrl: OVERPASS_URL,
          licence: OSM_LICENCE,
          fetchedAt,
          request: RESTRICTIONS_QUERY,
          rows: restrictions.rows,
        },
        wayContext: {
          source: "osm_way_context",
          sourceUrl: OVERPASS_URL,
          licence: OSM_LICENCE,
          fetchedAt,
          request: contextQ,
          rows: context.rows,
        },
        bridges: {
          source: "osm_bridge",
          sourceUrl: OVERPASS_URL,
          licence: OSM_LICENCE,
          fetchedAt,
          request: BRIDGES_QUERY,
          rows: bridges.rows,
        },
      },
      runId,
    );
    report.status = "succeeded";
    return report;
  } catch (err) {
    report.error = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    await pool.query(
      "UPDATE ingest_run SET finished_at = now(), status = $2, report = $3, error = $4 WHERE id = $1",
      [runId, report.status, JSON.stringify(report), report.error ?? null],
    );
  }
}
