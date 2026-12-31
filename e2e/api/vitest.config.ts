import { defineConfig } from "vitest/config";

/**
 * The API and socket tests, against a running server. TERMIX_E2E_URL names
 * one; without it the built backend starts on its own data (build:backend
 * first). See tests/helpers/env.ts for the rest.
 */
export default defineConfig({
  test: {
    root: import.meta.dirname,
    include: ["tests/**/*.api.ts"],
    globals: true,
    globalSetup: ["tests/helpers/global.ts"],
    setupFiles: ["tests/helpers/documented.ts"],
    // One server and one test host: files run one after another.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 90_000,
  },
});
