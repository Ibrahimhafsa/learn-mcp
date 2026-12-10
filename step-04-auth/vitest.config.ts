import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

// Runs the tests inside the Workers runtime, using this step's wrangler config.
export default defineConfig(async () => {
  // The sign-in database starts empty in every test run, so the tests build its
  // tables from the same migration files the real database uses.
  const migrations = await readD1Migrations(path.join(import.meta.dirname, "migrations"));
  return {
    // The first request in a file starts the Worker, which can take over 5 seconds.
    test: { testTimeout: 30_000, setupFiles: ["./test/apply-migrations.ts"] },
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          // The workerd bundled with the test pool is older than today's date in
          // wrangler.jsonc, so tests use the newest date it supports. Deploys still
          // use the date in wrangler.jsonc.
          compatibilityDate: "2026-08-22",
          bindings: {
            TEST_MIGRATIONS: migrations,
            // Fixed test values, so the tests need no .dev.vars. Not real secrets.
            BETTER_AUTH_URL: "http://localhost:8787",
            BETTER_AUTH_SECRET: "test-only-secret-not-used-anywhere-else-0123456789",
          },
        },
      }),
    ],
  };
});
