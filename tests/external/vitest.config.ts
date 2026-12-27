import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": resolve("src") } },
  test: { include: ["tests/external/assess.test.ts"], testTimeout: 1_800_000 },
});
