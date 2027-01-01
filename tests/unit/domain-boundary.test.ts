import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint({ cwd: process.cwd() });

async function lint(filePath: string, code: string) {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).filter((m) => m.ruleId === "no-restricted-imports");
}

describe("src/domain/ import boundary", () => {
  it.each([
    'import { getPool } from "../db/pool.ts";',
    'import { x } from "../../matching/query.ts";',
    'import { y } from "@/routing/valhalla.ts";',
    'import { useState } from "react";',
    'import pg from "pg";',
    'import { readFile } from "node:fs";',
  ])("rejects %s", async (code) => {
    expect(await lint("src/domain/synthetic_rule.ts", `${code}\nexport {};\n`)).toHaveLength(1);
  });

  it("allows imports inside domain/", async () => {
    const code =
      'import { a } from "./units.ts";\nimport { b } from "@/domain/status.ts";\nexport { a, b };\n';
    expect(await lint("src/domain/synthetic_rule.ts", code)).toHaveLength(0);
  });

  it.each([
    'import { ValhallaProvider } from "../routing/valhalla.ts";',
    'import { x } from "@/api/check-handler.ts";',
  ])("keeps src/matching/ independent of routing providers: rejects %s", async (code) => {
    expect(await lint("src/matching/synthetic_query.ts", `${code}\nexport {};\n`)).toHaveLength(1);
  });

  it("does not restrict other layers", async () => {
    expect(
      await lint("src/matching/synthetic_query.ts", 'import pg from "pg";\nexport { pg };\n'),
    ).toHaveLength(0);
  });
});
