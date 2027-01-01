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
    projects: [
      {
        extends: true,
        test: { name: "unit", include: ["tests/unit/**/*.test.ts"], environment: "node" },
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
