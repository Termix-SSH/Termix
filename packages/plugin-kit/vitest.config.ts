import path from "path";
import { defineConfig } from "vitest/config";

const here = import.meta.dirname;
const sdk = path.resolve(here, "../plugin-sdk/src");

export default defineConfig({
  resolve: {
    alias: [
      {
        find: "@termix-ssh/plugin-sdk/frontend",
        replacement: path.resolve(here, "./src/sdk/frontend.ts"),
      },
      {
        find: "@termix-ssh/plugin-sdk/ui",
        replacement: path.resolve(here, "./src/ui/plugin-host/sdk-ui.ts"),
      },
      // The SDK helpers the kit imports run from source in tests.
      {
        find: /^@termix-ssh\/plugin-sdk\/(changelog|docs|settings|manifest|desktop)$/,
        replacement: `${sdk}/$1.ts`,
      },
      {
        find: "@termix-ssh/plugin-host/testing",
        replacement: path.resolve(
          here,
          "./src/ui/plugin-host/testing-host.tsx",
        ),
      },
      { find: "@/types", replacement: path.resolve(here, "./src/types") },
      { find: "@", replacement: path.resolve(here, "./src/ui") },
    ],
  },
  test: {
    name: "plugin-kit",
    root: here,
    globals: true,
    environment: "jsdom",
    pool: "threads",
    setupFiles: ["@termix-ssh/plugin-sdk/testing/setup"],
    include: ["tests/**/*.test.{ts,tsx}"],
  },
});
