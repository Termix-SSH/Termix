import fs from "fs";
import path from "path";
import { defineConfig } from "vitest/config";
import { localeSplit } from "./scripts/vite-locale-split.mjs";

const SDK_SOURCE_PARTS = [
  "backend",
  "capabilities",
  "changelog",
  "db",
  "ddl",
  "desktop",
  "docs",
  "host-commands",
  "manifest",
  "net-guard",
  "openapi",
  "operations",
  "settings",
  "ssh-certs",
  "ssh-keys",
  "table-builder",
];

/** Kit files still byte for byte the same as core's, counted once under core. */
function kitCopiesOfCore(dirs: string[]): string[] {
  const copies: string[] = [];
  for (const dir of dirs) {
    const kitDir = path.join(__dirname, "packages/plugin-kit/src/ui", dir);
    for (const file of fs.readdirSync(kitDir, {
      recursive: true,
    }) as string[]) {
      if (!/\.tsx?$/.test(file)) continue;
      const core = path.join(__dirname, "src/ui", dir, file);
      if (!fs.existsSync(core)) continue;
      if (
        !fs.readFileSync(core).equals(fs.readFileSync(path.join(kitDir, file)))
      )
        continue;
      copies.push(
        path.posix.join(
          "packages/plugin-kit/src/ui",
          dir,
          file.split(path.sep).join("/"),
        ),
      );
    }
  }
  return copies;
}

export default defineConfig({
  plugins: [localeSplit()],
  resolve: {
    alias: [
      // The rest of the SDK runs from source too, so coverage counts it. The
      // package itself points at dist, which coverage leaves out.
      {
        find: "@termix-ssh/plugin-sdk/host-scripts",
        replacement: path.resolve(
          __dirname,
          "./packages/plugin-sdk/src/host-scripts/index.ts",
        ),
      },
      {
        find: new RegExp(
          "^@termix-ssh/plugin-sdk/(" + SDK_SOURCE_PARTS.join("|") + ")$",
        ),
        replacement: path.resolve(__dirname, "./packages/plugin-sdk/src/$1.ts"),
      },
      {
        find: "@termix-ssh/plugin-host/testing",
        replacement: path.resolve(
          __dirname,
          "./src/ui/plugin-host/testing-host.tsx",
        ),
      },
      { find: "@/types", replacement: path.resolve(__dirname, "./src/types") },
      { find: "@", replacement: path.resolve(__dirname, "./src/ui") },
    ],
  },
  test: {
    globals: true,
    globalSetup: ["./scripts/vitest.global.ts"],
    setupFiles: ["./scripts/vitest.setup.ts"],
    // Forks workers on Windows abort now and then (0xC0000409) in a random
    // file and Vitest reports "Worker exited unexpectedly". Threads don't.
    pool: "threads",
    // Only a hang should reach these, not a busy machine.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      reportsDirectory: "./coverage",
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/coverage/**",
        "electron/**",
        "scripts/**",
        "**/*.config.*",
        "**/*.test.{ts,tsx}",
        "src/backend/test-helpers/**",
        "src/backend/tests/**",
        "src/ui/tests/**",
        "src/ui/locales/**",
        // wasm-bindgen output, built from the Rust engine.
        "src/backend/features/remote-desktop/engine/wasm/**",
        // Test helpers for plugin authors; they never run in Termix itself.
        "packages/plugin-sdk/src/testing.ts",
        "packages/plugin-sdk/src/testing/**",
        // The kit's own frame runtime counts. The rest of the kit is a frozen
        // copy of core UI code that core's own suite covers.
        "packages/plugin-kit/scripts/**",
        "packages/plugin-kit/tests/**",
        "packages/plugin-kit/src/{sdk,types}/**",
        "packages/plugin-kit/src/ui/{api,auth,components,contexts,dashboard,diagnostics,features,hooks,i18n,lib,locales,look,manage,onboarding,plugins,settings,shell,sidebar,ssh}/**",
        "packages/plugin-kit/src/ui/main-axios.ts",
        ...kitCopiesOfCore(["plugin-frame", "plugin-host"]),
      ],
    },
    projects: [
      {
        extends: true,
        test: {
          name: "backend",
          environment: "node",
          include: ["src/backend/**/*.test.ts"],
          setupFiles: [
            "./scripts/vitest.setup.ts",
            "./src/backend/tests/fixtures/in-process-runner.ts",
          ],
          // The repository tests can be pointed at a real Postgres or MySQL
          // (TEST_DIALECT). Connecting, migrating and clearing tables between
          // tests costs seconds there, against microseconds for in-memory
          // SQLite, so those runs get longer.
          testTimeout: process.env.TEST_DIALECT ? 60_000 : 30_000,
          hookTimeout: process.env.TEST_DIALECT ? 60_000 : 30_000,
        },
      },
      {
        extends: true,
        test: {
          name: "frontend",
          environment: "jsdom",
          include: ["src/ui/**/*.test.{ts,tsx}"],
          setupFiles: [
            "./scripts/vitest.setup.ts",
            "./scripts/vitest.setup-ui.ts",
          ],
        },
      },
      {
        extends: true,
        test: {
          name: "scripts",
          environment: "node",
          include: ["scripts/**/*.test.ts"],
        },
      },
      "packages/plugin-sdk/vitest.config.ts",
      "packages/plugin-kit/vitest.config.ts",
    ],
  },
});
