import path from "path";
import { defineConfig } from "vitest/config";

const here = import.meta.dirname;
const kit = path.resolve(here, "../plugin-kit/src");

// SDK tests run on the frozen kit, the same code plugins get, never on core.
export default defineConfig({
  resolve: {
    alias: [
      {
        find: "@termix-ssh/plugin-sdk/frontend",
        replacement: `${kit}/sdk/frontend.ts`,
      },
      {
        find: "@termix-ssh/plugin-sdk/ui",
        replacement: `${kit}/ui/plugin-host/sdk-ui.ts`,
      },
      {
        find: "@termix-ssh/plugin-host/testing",
        replacement: `${kit}/ui/plugin-host/testing-host.tsx`,
      },
      {
        find: "@termix-ssh/plugin-sdk/host-scripts",
        replacement: path.resolve(here, "./src/host-scripts/index.ts"),
      },
      {
        find: /^@termix-ssh\/plugin-sdk\/([a-z-]+)$/,
        replacement: path.resolve(here, "./src/$1.ts"),
      },
      { find: "@/types", replacement: `${kit}/types` },
      { find: "@", replacement: `${kit}/ui` },
    ],
  },
  test: {
    name: "plugin-sdk",
    root: here,
    globals: true,
    environment: "node",
    pool: "threads",
    include: ["tests/**/*.test.{ts,tsx}"],
    server: { deps: { inline: [/cli-bundle-test/] } },
  },
});
