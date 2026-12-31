/**
 * The vitest config every plugin uses.
 *
 * A plugin's vitest.config.ts is one line:
 *
 *   import { pluginVitestConfig } from "@termix-ssh/plugin-sdk/vitest-preset";
 *   export default pluginVitestConfig(import.meta.url);
 *
 * Two projects: tests/backend runs in node, tests/frontend in jsdom.
 */

import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Walks up from a plugin directory to a Termix checkout, if it is in one.
 *
 * Inside the repo the SDK's browser entries and the test host resolve to
 * the plugin kit's source, so a test exercises the real registries. Outside it they
 * resolve to the builds the SDK ships in dist/host.
 */
function findRepoRoot(startDir: string): string | null {
  let dir = startDir;
  for (;;) {
    if (fs.existsSync(path.join(dir, "packages", "plugin-kit", "src", "ui"))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * termix-plugin build turns a .wasm or font import into its bytes. Tests get the same,
 * so code that imports a module compiles it the same way under vitest.
 */
export function wasmBinaryPlugin() {
  return {
    name: "termix-wasm-binary",
    enforce: "pre" as const,
    load(id: string) {
      const file = id.split("?")[0];
      if (![".wasm", ".ttf", ".otf"].some((ext) => file.endsWith(ext))) {
        return null;
      }
      const base64 = fs.readFileSync(file).toString("base64");
      return `export default new Uint8Array(Buffer.from(${JSON.stringify(base64)}, "base64"));`;
    },
  };
}

export interface PluginVitestOptions {
  /** Extra aliases merged over the defaults. */
  alias?: Record<string, string>;
}

export function pluginVitestConfig(
  configUrl: string,
  options: PluginVitestOptions = {},
) {
  const pluginDir = path.dirname(fileURLToPath(configUrl));
  const manifestPath = path.join(pluginDir, "manifest.json");
  const pluginId: string =
    (fs.existsSync(manifestPath) &&
      JSON.parse(fs.readFileSync(manifestPath, "utf8")).id) ||
    path.basename(pluginDir);
  const setupFile = fileURLToPath(
    new URL("./testing/setup.js", import.meta.url),
  );

  const repoRoot = findRepoRoot(pluginDir);
  const kit = repoRoot && path.join(repoRoot, "packages", "plugin-kit", "src");
  // Inside a Termix checkout the SDK's browser entries resolve to the kit's
  // source and the test host is the kit's, so renderWithApp exercises the
  // real registries and the plugin shares one SDK instance with them.
  const alias: Record<string, string> = {
    ...(kit
      ? {
          "@termix-ssh/plugin-sdk/frontend": path.join(
            kit,
            "sdk",
            "frontend.ts",
          ),
          "@termix-ssh/plugin-sdk/ui": path.join(
            kit,
            "ui",
            "plugin-host",
            "sdk-ui.ts",
          ),
          "@termix-ssh/plugin-host/testing": path.join(
            kit,
            "ui",
            "plugin-host",
            "testing-host.tsx",
          ),
          // The kit's own modules behind sdk-ui and the test host import each
          // other this way. Plugin code may not (eslint refuses it).
          "@/types": path.join(kit, "types"),
          "@": path.join(kit, "ui"),
        }
      : {
          // Outside a Termix checkout: the UI kit resolves through the
          // package, and the test host is the copy the SDK ships.
          "@termix-ssh/plugin-host/testing": fileURLToPath(
            new URL("./host/testing-host.js", import.meta.url),
          ),
        }),
    ...options.alias,
  };

  // Forks workers on Windows abort now and then with "Worker exited
  // unexpectedly". Threads don't.
  const pool = "threads" as const;

  const plugins = [wasmBinaryPlugin()];

  // A local SDK linked into node_modules sits outside the plugin folder, so
  // Vite must be allowed to read it, and React must come from the plugin.
  const sdkDir = fs.realpathSync(fileURLToPath(new URL("..", import.meta.url)));
  const server = { fs: { allow: [pluginDir, sdkDir] } };
  // dedupe alone is not enough: react-dom or the testing library loaded from
  // the linked SDK's own node_modules pull in a second React, and hooks then
  // see no renderer.
  if (!sdkDir.startsWith(pluginDir)) {
    const pluginRequire = createRequire(path.join(pluginDir, "package.json"));
    for (const name of [
      "react",
      "react-dom",
      "@testing-library/react",
      "react-i18next",
      "i18next",
    ]) {
      if (alias[name]) continue;
      try {
        alias[name] = path.dirname(
          pluginRequire.resolve(`${name}/package.json`),
        );
      } catch {
        // Not installed in the plugin: leave it to normal resolution.
      }
    }
  }
  const resolve = {
    alias,
    dedupe: ["react", "react-dom", "react-i18next", "i18next"],
  };

  return {
    plugins,
    server,
    resolve,
    test: {
      globals: true,
      setupFiles: [setupFile],
      pool,
      projects: [
        {
          // Everything is spelled out here. Vitest 5 would add it all twice.
          extends: false,
          plugins,
          server,
          resolve,
          test: {
            name: `${pluginId}:backend`,
            root: pluginDir,
            environment: "node",
            pool,
            globals: true,
            setupFiles: [setupFile],
            include: ["tests/backend/**/*.test.ts"],
          },
        },
        {
          // Everything is spelled out here. Vitest 5 would add it all twice.
          extends: false,
          plugins,
          server,
          resolve,
          test: {
            name: `${pluginId}:frontend`,
            root: pluginDir,
            environment: "jsdom",
            pool,
            globals: true,
            setupFiles: [setupFile],
            // Run the SDK through Vite rather than plain Node, so its import
            // of the test host sees the alias above and the plugin and the
            // host share one copy of @termix-ssh/plugin-sdk/frontend.
            server: { deps: { inline: [/@termix-ssh\/plugin-sdk/] } },
            include: ["tests/frontend/**/*.test.{ts,tsx}"],
          },
        },
      ],
    },
  };
}
