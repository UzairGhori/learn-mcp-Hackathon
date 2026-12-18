import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Runs the tests inside the Workers runtime (workerd) through Miniflare, using
// the same Wrangler config as the deployed Worker. That gives the test the real
// `src/index.ts` entry point, `cloudflare:workers` exports and Worker globals.
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
    }),
  ],
  test: {
    // The first request in each file pays workerd's startup cost (a few
    // seconds here), which is far longer than Vitest's 5-second default.
    // Tests that seed or read many notes set a larger timeout themselves.
    testTimeout: 30_000,
  },
});
