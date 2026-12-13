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
});
