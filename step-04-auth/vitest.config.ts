import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

// Runs the tests inside the Workers runtime, using this step's wrangler config.
export default defineConfig({
  // The first request in a file starts the Worker, which can take over 5 seconds.
  test: { testTimeout: 30_000 },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      // The workerd bundled with the test pool is older than today's date in
      // wrangler.jsonc, so tests use the newest date it supports. Deploys still
      // use the date in wrangler.jsonc.
      miniflare: { compatibilityDate: "2026-08-22" },
    }),
  ],
});
