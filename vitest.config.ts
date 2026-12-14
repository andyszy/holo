import { defineConfig } from "vitest/config";

export default defineConfig({
  // The app's "@/..." import alias (tsconfig paths), for tests of browser modules.
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
  test: {
    environment: "edge-runtime",
    include: ["tests/**/*.test.ts"],
    server: { deps: { inline: ["convex-test"] } },
    // Keep memory low: one worker, the suite is small.
    fileParallelism: false,
  },
});
