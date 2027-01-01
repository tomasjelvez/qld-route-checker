import path from "node:path";
import { defineConfig } from "vitest/config";

// Local runs read .env; CI sets DATABASE_URL directly. Existing variables are not overwritten.
try {
  process.loadEnvFile(".env");
} catch {
  // No .env file.
}

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    coverage: {
      provider: "v8",
      include: ["src/domain/**/*.ts"],
      reporter: ["text", "json-summary"],
      // Plan Phase 3: at least 95 % branch coverage for the pure rules.
      thresholds: { branches: 95 },
    },
    projects: [
      {
        extends: true,
        test: { name: "unit", include: ["tests/unit/**/*.test.{ts,tsx}"], environment: "node" },
      },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          environment: "node",
          // Each file creates its own database, so files can run in parallel; tests inside a file cannot.
          sequence: { concurrent: false },
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
