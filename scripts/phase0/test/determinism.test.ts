import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OUTPUT_DIR } from "../src/config.ts";

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/analyze.ts");
const hashOutput = async () =>
  createHash("sha256").update(await readFile(path.join(OUTPUT_DIR, "analysis.json"))).digest("hex");

test("the analysis gives byte-identical output when run again on the saved samples", async () => {
  execFileSync(process.execPath, [script], { stdio: "ignore" });
  const first = await hashOutput();
  execFileSync(process.execPath, [script], { stdio: "ignore" });
  assert.equal(await hashOutput(), first);
});
