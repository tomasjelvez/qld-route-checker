import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { SAMPLES_DIR, TMR_LAYERS } from "../src/config.ts";
import { validateTmrFeatures } from "../src/schema.ts";

test("every saved TMR sample record passes the Zod schema", async () => {
  for (const layer of TMR_LAYERS) {
    const fc = JSON.parse(await readFile(path.join(SAMPLES_DIR, `tmr-layer-${layer}.geojson`), "utf8"));
    const report = validateTmrFeatures(fc.features);
    assert.equal(report.invalid.length, 0, `layer ${layer}: ${JSON.stringify(report.invalid)}`);
    assert.equal(report.valid.length, fc.features.length);
  }
});

test("an invalid record is reported with its objectid and the failing field", async () => {
  const fc = JSON.parse(await readFile(path.join(SAMPLES_DIR, "tmr-layer-21.geojson"), "utf8"));
  const synthetic_bad_record = structuredClone(fc.features[0]);
  synthetic_bad_record.properties.vertical_clearance_m = "4.3m";
  synthetic_bad_record.properties.unexpected_field = 1;
  const report = validateTmrFeatures([fc.features[1], synthetic_bad_record]);
  assert.equal(report.valid.length, 1);
  assert.equal(report.invalid.length, 1);
  assert.equal(report.invalid[0].index, 1);
  assert.equal(report.invalid[0].objectid, synthetic_bad_record.properties.objectid);
  const issues = report.invalid[0].issues.join("\n");
  assert.match(issues, /vertical_clearance_m/);
  assert.match(issues, /unexpected_field/);
});
