/**
 * Builds the pieces of the plugin SDK that come from the plugin kit
 * (packages/plugin-kit, the frozen copy plugin frames run on):
 *
 *   dist/host/ui.js            @termix-ssh/plugin-sdk/ui, the UI kit
 *   dist/host/testing-host.js  what renderWithApp() renders plugins into
 *   dist/host/core-classes.json  the classes the frame CSS has rules for
 *   dist/host/frame-host.js    runs one plugin outside the shell (mobile app)
 *   dist/host/frame-host.css   the kit's compiled CSS for that frame
 *
 * Inside Termix the page's import map points @termix-ssh/plugin-sdk/ui at the
 * shell's own copy, so ui.js is never loaded there. It exists so a plugin in
 * its own repo can typecheck and run its tests without a Termix checkout.
 *
 * One esbuild run with code splitting, so both entries share one copy of the
 * registries: a test host with its own registries would never see what the
 * plugin's components registered.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import * as esbuild from "esbuild";
import { compile, optimize } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import { classNamesInCss } from "../packages/plugin-sdk/cli/lib/css-classes.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const kit = path.join(root, "packages", "plugin-kit");
const outDir = path.join(root, "packages", "plugin-sdk", "dist", "host");

// Shared with the plugin, so never a second copy. Same list the page's import
// map provides, plus the test library the host renders with.
const EXTERNALS = [
  "react",
  "react-dom",
  "react/jsx-runtime",
  "react-dom/client",
  "i18next",
  "react-i18next",
  "sonner",
  "@termix-ssh/plugin-sdk/frontend",
  "@testing-library/react",
];

fs.rmSync(outDir, { recursive: true, force: true });

await esbuild.build({
  entryPoints: {
    ui: path.join(kit, "src/ui/plugin-host/sdk-ui.ts"),
    "testing-host": path.join(kit, "src/ui/plugin-host/testing-host.tsx"),
    "frame-host": path.join(kit, "src/ui/plugin-host/frame-host.tsx"),
  },
  outdir: outDir,
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  jsx: "automatic",
  logLevel: "warning",
  external: EXTERNALS,
  alias: {
    "@/types": path.join(kit, "src/types"),
    "@": path.join(kit, "src/ui"),
  },
  loader: {
    ".css": "empty",
    ".svg": "dataurl",
    ".png": "dataurl",
    ".woff": "empty",
    ".woff2": "empty",
    ".ttf": "empty",
  },
  // import.meta.glob is Vite's; outside Termix the host ships English only,
  // so the translated locale files it would list are simply none.
  banner: { js: "const __termixNoGlob = () => ({});" },
  define: {
    // esbuild picks "development" for an unminified build, which sends core's
    // requests to the Vite dev proxy on any server without a port.
    "process.env.NODE_ENV": '"production"',
    "import.meta.glob": "__termixNoGlob",
    "import.meta.env.DEV": "false",
    "import.meta.env.PROD": "true",
    "import.meta.env.MODE": '"production"',
    "import.meta.env.BASE_URL": '"/"',
    "import.meta.env":
      '{"DEV":false,"PROD":true,"MODE":"production","SSR":false,"BASE_URL":"/"}',
  },
});

// Types for @termix-ssh/plugin-sdk/ui: the declarations tsc emits for sdk-ui.ts
// and everything it reaches, with the kit's "@/" paths made relative.
const typesDir = path.join(outDir, "types");
const tsc = spawnSync(
  process.execPath,
  [
    path.join(root, "node_modules", "@typescript", "native", "bin", "tsc"),
    "-p",
    path.join(kit, "tsconfig.sdk-ui.json"),
    "--outDir",
    typesDir,
  ],
  { cwd: kit, stdio: "inherit" },
);
if (tsc.status !== 0) process.exit(tsc.status ?? 1);
// The kit's copy of the frontend module; plugins get those types from the
// package itself, and the declarations import it by its package name.
fs.rmSync(path.join(typesDir, "src", "sdk"), { recursive: true, force: true });

const srcTypes = path.join(typesDir, "src");
function rewrite(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      rewrite(file);
      continue;
    }
    if (!entry.name.endsWith(".d.ts")) continue;
    const text = fs
      .readFileSync(file, "utf8")
      .replace(
        /(["'])@\/(types(?=[/"'])|)([^"']*)\1/g,
        (_match, quote, types, rest) => {
          const target = types
            ? path.join(srcTypes, "types", rest.replace(/^\//, ""))
            : path.join(srcTypes, "ui", rest);
          let relative = path
            .relative(path.dirname(file), target)
            .replaceAll("\\", "/")
            .replace(/\.tsx?$/, "");
          if (!relative.startsWith(".")) relative = `./${relative}`;
          return `${quote}${relative}${quote}`;
        },
      );
    fs.writeFileSync(file, text);
  }
}
rewrite(srcTypes);
// docs.d.ts imports its page list, which tsc does not copy.
fs.copyFileSync(
  path.join(kit, "src/ui/lib/docs-pages.json"),
  path.join(srcTypes, "ui/lib/docs-pages.json"),
);
fs.writeFileSync(
  path.join(outDir, "ui.d.ts"),
  'export * from "./types/src/ui/plugin-host/sdk-ui.js";\n',
);

// The design tokens termix-plugin build compiles a plugin's classes against.
fs.copyFileSync(
  path.join(kit, "src/ui/theme.css"),
  path.join(outDir, "theme.css"),
);

// Every class the frame CSS has a rule for, found the way the kit's Vite
// build finds them (its root is the kit folder, and the kit's index.css adds
// the frozen class list), so termix-plugin build knows which classes it shares.
const indexCss = path.join(kit, "src/ui/index.css");
const compiler = await compile(fs.readFileSync(indexCss, "utf8"), {
  base: path.dirname(indexCss),
  onDependency: () => {},
});
const rootSource =
  compiler.root === "none"
    ? []
    : compiler.root === null
      ? [{ base: kit, pattern: "**/*", negated: false }]
      : [{ ...compiler.root, negated: false }];
const scanner = new Scanner({
  sources: [...rootSource, ...compiler.sources],
});
const coreCss = optimize(compiler.build(scanner.scan()), {
  minify: true,
}).code;
const coreClasses = [...classNamesInCss(coreCss)].sort();
fs.writeFileSync(
  path.join(outDir, "core-classes.json"),
  `${JSON.stringify(coreClasses)}\n`,
);

// The frame host has no Vite build to load the kit's CSS, so it gets it here.
fs.writeFileSync(path.join(outDir, "frame-host.css"), coreCss);

console.log(`Built the SDK host modules into ${path.relative(root, outDir)}`);
