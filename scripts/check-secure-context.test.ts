import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { scan, scanSource } = require("./check-secure-context.cjs");

const apis = (source: string) =>
  scanSource(source).map((p: { api: string }) => p.api);

describe("check-secure-context", () => {
  it("flags bare uses of each API", () => {
    expect(apis("const id = crypto.randomUUID();")).toEqual([
      "crypto.randomUUID",
    ]);
    expect(apis("await window.crypto.subtle.digest('SHA-256', d);")).toEqual([
      "crypto.subtle",
    ]);
    expect(apis("await navigator.clipboard.writeText(text);")).toEqual([
      "navigator.clipboard",
    ]);
    expect(
      apis("void navigator.clipboard\n  .writeText(x)\n  .catch(() => {});"),
    ).toEqual(["navigator.clipboard"]);
    expect(apis("const id = crypto?.randomUUID();")).toEqual([
      "crypto.randomUUID",
    ]);
  });

  it("accepts optional chaining, nearby checks and the ok comment", () => {
    expect(apis("await navigator.clipboard?.writeText(text);")).toEqual([]);
    expect(apis("const id = crypto.randomUUID?.() ?? fallback();")).toEqual([]);
    expect(
      apis(
        'if (typeof globalThis.crypto?.randomUUID === "function") {\n  return globalThis.crypto.randomUUID();\n}',
      ),
    ).toEqual([]);
    expect(
      apis(
        'return typeof crypto !== "undefined" && "randomUUID" in crypto\n  ? crypto.randomUUID()\n  : other();',
      ),
    ).toEqual([]);
    expect(
      apis(
        "if (!navigator.clipboard) return legacy();\nawait navigator.clipboard.readText();",
      ),
    ).toEqual([]);
    expect(
      apis(
        "if (!window.isSecureContext) return;\nawait crypto.subtle.digest(a, b);",
      ),
    ).toEqual([]);
    expect(
      apis(
        "// secure-context-ok: only runs in Electron\nconst id = crypto.randomUUID();",
      ),
    ).toEqual([]);
    expect(apis(" * navigator.clipboard is missing over http")).toEqual([]);
  });

  it("a check far above a use does not count", () => {
    const filler = Array.from({ length: 20 }, () => "noop();").join("\n");
    expect(
      apis(
        `if (navigator.clipboard) ok();\n${filler}\nnavigator.clipboard.readText();`,
      ),
    ).toEqual(["navigator.clipboard"]);
  });

  it("walks folders and skips tests and dependencies", () => {
    const root = mkdtempSync(join(tmpdir(), "secure-context-"));
    mkdirSync(join(root, "src", "tests"), { recursive: true });
    mkdirSync(join(root, "src", "node_modules"), { recursive: true });
    writeFileSync(join(root, "src", "a.tsx"), "crypto.randomUUID();\n");
    writeFileSync(join(root, "src", "a.test.tsx"), "crypto.randomUUID();\n");
    writeFileSync(join(root, "src", "tests", "b.ts"), "crypto.randomUUID();\n");
    writeFileSync(
      join(root, "src", "node_modules", "c.js"),
      "crypto.randomUUID();\n",
    );
    const problems = scan([join(root, "src")]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ line: 1, api: "crypto.randomUUID" });
    expect(problems[0].file).toMatch(/a\.tsx$/);
  });
});
