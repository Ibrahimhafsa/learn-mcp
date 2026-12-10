import { existsSync } from "node:fs";
import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

// Neon connection strings for the tests live in .env.test (git-ignored), never in
// code. They point at the step-05-dev branch, never at the branch being graded.
const envTest = path.join(import.meta.dirname, ".env.test");
if (existsSync(envTest)) process.loadEnvFile(envTest);

// Runs the tests inside the Workers runtime, using this step's wrangler config.
export default defineConfig(async () => {
  // The sign-in database starts empty in every test run, so the tests build its
  // tables from the same migration files the real database uses.
  const migrations = await readD1Migrations(path.join(import.meta.dirname, "migrations"));
  return {
    // The first request in a file starts the Worker, which can take over 5 seconds.
    test: {
      testTimeout: 30_000,
      setupFiles: ["./test/apply-migrations.ts"],
    },
    resolve: {
      // pg is CommonJS and calls require("pg-protocol"). The test loader would
      // hand it the package's ES-module build, which a require cannot load, so
      // point it at the CommonJS build. (Only the tests need these aliases:
      // Wrangler's bundler picks the right build by itself.)
      alias: {
        "pg-protocol": path.join(import.meta.dirname, "node_modules/pg-protocol/dist/index.js"),
        // Same problem: the test loader picks pg-cloudflare's empty Node stub, but
        // inside the Workers runtime we need its real socket (CloudflareSocket).
        "pg-cloudflare": path.join(import.meta.dirname, "node_modules/pg-cloudflare/dist/index.js"),
      },
    },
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
            // The Worker under test connects with the least-privileged app role.
            // Test code uses the owner role only to insert and remove fixtures.
            DATABASE_URL: process.env.TEST_APP_URL ?? "",
            TEST_APP_URL: process.env.TEST_APP_URL ?? "",
            TEST_OWNER_URL: process.env.TEST_OWNER_URL ?? "",
          },
        },
      }),
    ],
  };
});
