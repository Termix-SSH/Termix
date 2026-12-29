import { afterEach, describe, expect, it } from "vitest";
import { ESLint } from "eslint";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { problems } = require("./check-lint-limits.cjs") as {
  problems: (root?: string) => string[];
};
const { findCycles } = require("./check-import-cycles.cjs") as {
  findCycles: (root?: string) => string[][];
};

const ROOT = path.resolve(import.meta.dirname, "..");

/** What the real ESLint config says about code at a path in the repo. */
async function lint(file: string, code: string, list: string[] = []) {
  const eslint = new ESLint({
    cwd: ROOT,
    overrideConfig: [
      {
        files: ["**/*.{ts,cjs}"],
        rules: { "limits/complexity": ["error", { max: 25, list }] },
      },
    ],
  });
  const [result] = await eslint.lintText(code, {
    filePath: path.join(ROOT, file),
  });
  return result.messages
    .filter((m) =>
      ["limits/complexity", "max-depth", "no-restricted-imports"].includes(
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

  it("fails a new function over 25 and passes one at 25", async () => {
    expect(await lint(file, branchy("fine", 25))).toEqual([]);
    const [message] = await lint(file, branchy("big", 26));
    expect(message).toContain('"big" has a complexity of 26');
    expect(message).toContain(`"${file} > big: 26"`);
  });

  it("covers the desktop code and the scripts too", async () => {
    const code = branchy("big", 26)
      .replace("export ", "")
      .replace(": number", "");
    expect(await lint("electron/made-up.cjs", code)).toHaveLength(1);
    expect(await lint("scripts/made-up.cjs", code)).toHaveLength(1);
  });

  it("lets a listed function stay, but not grow", async () => {
    const list = [`${file} > big: 30`];
    expect(await lint(file, branchy("big", 30), list)).toEqual([]);
    expect(await lint(file, branchy("big", 28), list)).toEqual([]);
    const [grew] = await lint(file, branchy("big", 31), list);
    expect(grew).toContain("grew from a complexity of 30 to 31");
  });

  it("asks for the line to go once the function is fine or gone", async () => {
    const list = [`${file} > big: 30`];
    for (const code of [branchy("big", 25), "export const x = 1;\n"]) {
      const [message] = await lint(file, code, list);
      expect(message).toContain(`Remove the line "${file} > big: 30"`);
    }
  });

  it("names unnamed functions by what they are handed to", async () => {
    const code = `const router = { get: (_: string, run: unknown) => run };
export function register() {
  router.get("/list", (n: number) => {
${"    if (n) n++;\n".repeat(25)}    return n;
  });
}
`;
    const [message] = await lint(file, code);
    expect(message).toContain("register > router.get /list callback");
  });

  it("counts functions of one name one line each", async () => {
    const handler = (complexity: number) =>
      `  run((n: number) => {\n${"    if (n) n++;\n".repeat(complexity - 1)}  });\n`;
    const code = `const run = (_: unknown) => {};
export function f() {
${handler(26)}${handler(28)}}
`;
    const line = `${file} > f > run callback`;
    expect(await lint(file, code, [`${line}: 28`, `${line}: 26`])).toEqual([]);
    const [message] = await lint(file, code, [`${line}: 28`]);
    expect(message).toContain("has a complexity of 26");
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
    expect(scripts.lint).toContain("check-lint-limits.cjs");
  });
});

describe("the list of old cases", () => {
  it("is in order and every file on it exists", () => {
    expect(problems()).toEqual([]);
  });

  it("only shrinks", () => {
    const list = require("./lint-limits.json") as string[];
    expect(list.length).toBeLessThanOrEqual(253);
  });

  it("says what to do about a bad line or a loose tsconfig", () => {
    const strict = '{ "compilerOptions": { "strict": true } }';
    const dir = fixture({
      "scripts/lint-limits.json": JSON.stringify([
        "src/b.ts > f: 30",
        "src/a.ts > f: 30",
        "src/b.ts > f: 3",
      ]),
      "src/b.ts": "",
      "tsconfig.app.json": '{ "compilerOptions": { "strict": false } }',
      "tsconfig.node.json": strict,
      "tsconfig.electron.json": strict,
      "e2e/tsconfig.json": strict,
      "e2e/api/tsconfig.json": strict,
      "packages/plugin-sdk/tsconfig.json": strict,
    });
    expect(problems(dir)).toEqual([
      'Set "strict": true in tsconfig.app.json again.',
      expect.stringContaining("is not sorted"),
      expect.stringContaining('Remove the line "src/a.ts > f: 30"'),
      expect.stringContaining('"src/b.ts > f: 3" in'),
    ]);
  });
});
