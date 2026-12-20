// The tests run offline inside the Workers runtime (Miniflare), with a local KV, the site's files, and test secrets.
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          bindings: {
            NOTICE_TO: "owner@example.com",
            IP_HASH_KEY: "test-key",
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/setup-storage.js"],
    },
  };
});
