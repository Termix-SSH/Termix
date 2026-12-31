import { afterEach, describe, expect, it } from "vitest";
import { ESLint } from "eslint";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { looseConfigs } = require("./check-strict.cjs") as {
  looseConfigs: (root?: string) => string[];
};
const { findCycles } = require("./check-import-cycles.cjs") as {
  findCycles: (root?: string) => string[][];
};

const ROOT = path.resolve(import.meta.dirname, "..");

/** What the real ESLint config says about code at a path in the repo. */
async function lint(file: string, code: string) {
  const eslint = new ESLint({ cwd: ROOT });
  const [result] = await eslint.lintText(code, {
    filePath: path.join(ROOT, file),
  });
  return result.messages
    .filter((m) =>
      ["complexity", "max-depth", "no-restricted-imports"].includes(
        m.ruleId ?? "",
      ),
    )
    .map((m) => m.message);
}

/** A function with the given complexity. */
const branchy = (name: string, complexity: number) =>
  `export function ${name}(n: number) {\n${"  if (n) n++;\n".repeat(
    complexity - 1,
  )}  return n;\n}\n`;

describe("the complexity limit", { timeout: 60_000 }, () => {
  const file = "src/backend/utils/made-up.ts";

  it("fails a function over 25 and passes one at 25", async () => {
    expect(await lint(file, branchy("fine", 25))).toEqual([]);
    expect(await lint(file, branchy("big", 26))).toEqual([
      "Function 'big' has a complexity of 26. Maximum allowed is 25.",
    ]);
  });

  it("covers the desktop code and the scripts too", async () => {
    const code = branchy("big", 26)
      .replace("export ", "")
      .replace(": number", "");
    expect(await lint("electron/made-up.cjs", code)).toHaveLength(1);
    expect(await lint("scripts/made-up.cjs", code)).toHaveLength(1);
  });

  it("fails nesting deeper than 5", async () => {
    const code = `export function f(n: number) {
  ${"if (n) { ".repeat(6)}n++; ${"}".repeat(6)}
  return n;
}
`;
    expect(await lint(file, code)).toEqual([
      expect.stringContaining("nested too deeply"),
    ]);
  });
});

describe("the layers", { timeout: 60_000 }, () => {
  it.each([
    ["src/backend/hosts/made-up.ts", "../features/docker/activate.js"],
    ["src/backend/utils/made-up.ts", "../plugins/runtime.js"],
    ["src/ui/lib/made-up.ts", "@/features/docker"],
    ["src/ui/components/made-up.ts", "../shell/tabUtils"],
    ["src/types/made-up.ts", "../ui/sidebar/tree/SidebarTree"],
    ["src/ui/shell/made-up.ts", "@/main-axios"],
  ])("stops %s importing %s", async (file, target) => {
    expect(await lint(file, `export * from "${target}";\n`)).toHaveLength(1);
  });

  it.each([
    ["src/backend/hosts/made-up.ts", "../plugins/loaded.js"],
    ["src/backend/features/docker/made-up.ts", "../shared/logger.js"],
    ["src/ui/registry/made-up.ts", "@/app-api/shell"],
    ["src/ui/shell/made-up.ts", "@/features/docker"],
  ])("lets %s import %s", async (file, target) => {
    expect(await lint(file, `export * from "${target}";\n`)).toEqual([]);
  });
});

let root: string | null = null;

afterEach(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true });
  root = null;
});

function fixture(files: Record<string, string>): string {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "code-limits-"));
  for (const [file, content] of Object.entries(files)) {
    const full = path.join(root, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return root;
}

describe("import cycles", () => {
  it("finds one through types, aliases, .js names and require", () => {
    const dir = fixture({
      "src/backend/a.ts": 'import type { B } from "./b.js";',
      "src/backend/b.ts": 'export const c = () => import("./deep");',
      "src/backend/deep/index.ts": 'export * from "../a.js";',
      "src/ui/x.tsx": 'import "@/y";',
      "src/ui/y.ts": 'type T = import("./x").T;',
      "electron/one.cjs": 'require("./two.cjs");',
      "electron/two.cjs": 'require("./one.cjs");',
    });
    expect(findCycles(dir).map((cycle) => cycle.length - 1)).toEqual([2, 3, 2]);
  });

  it("passes a tree and leaves tests and packages out", () => {
    const dir = fixture({
      "src/backend/a.ts": 'import "./b.js"; import "node:fs"; import "ws";',
      "src/backend/b.ts": "// import './a.js'",
      "src/backend/tests/t.ts": 'import "./u.js";',
      "src/backend/tests/u.ts": 'import "./t.js";',
    });
    expect(findCycles(dir)).toEqual([]);
  });

  it("is part of npm run lint", () => {
    const { scripts } = JSON.parse(
      fs.readFileSync(path.join(ROOT, "package.json"), "utf8"),
    );
    expect(scripts.lint).toContain("check-import-cycles.cjs");
    expect(scripts.lint).toContain("check-strict.cjs");
  });
});

describe("strict types", () => {
  it("are on in every config of ours", () => {
    expect(looseConfigs()).toEqual([]);
  });

  it("are missed when a config turns them off", () => {
    const strict = '{ "compilerOptions": { "strict": true } }';
    const dir = fixture({
      "tsconfig.app.json": '{ "compilerOptions": { "strict": false } }',
      "tsconfig.node.json": "{}",
      "tsconfig.electron.json": strict,
      "e2e/tsconfig.json": strict,
      "e2e/api/tsconfig.json": strict,
      "packages/plugin-sdk/tsconfig.json": strict,
    });
    expect(looseConfigs(dir)).toEqual([
      "tsconfig.app.json",
      "tsconfig.node.json",
    ]);
  });
});
