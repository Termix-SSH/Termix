import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { scan, scanSource } = require("./check-lint-reasons.cjs");

// Built from parts so this file does not trip the check itself.
const off = "eslint-" + "disable";
const ignore = "@ts-" + "ignore";
const lines = (source: string) =>
  scanSource(source).map((p: { line: number }) => p.line);

describe("check-lint-reasons", () => {
  it("flags every kind of directive with no reason", () => {
    expect(
      lines(
        [
          `// ${off}-next-line no-empty`,
          `const a = 1; // ${off}-line`,
          `/* ${off} */`,
          `{/* ${off}-next-line no-empty */}`,
          `// ${off}-next-line no-empty -- `,
          `// ${ignore}`,
          `/* ${ignore}: */`,
        ].join("\n"),
      ),
    ).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("takes a reason on the line or later in the block", () => {
    expect(
      lines(
        [
          `// ${off}-next-line no-empty -- nothing to do here`,
          `/* ${off} no-empty -- generated */`,
          `/* ${off} no-empty`,
          ` * -- the reason is down here */`,
          `// ${ignore} electron has no types for this`,
          `// the ${off} word in a sentence is fine`,
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("skips the frozen kit, wasm bindings and other files", () => {
    const root = mkdtempSync(join(tmpdir(), "lint-reasons-"));
    const files = [
      "src/a.ts",
      "src/engine/wasm/b.d.ts",
      "packages/plugin-kit/src/c.ts",
      "notes.md",
    ];
    for (const file of files) {
      mkdirSync(join(root, file, ".."), { recursive: true });
      writeFileSync(join(root, file), `/* ${off} */\n`);
    }
    expect(scan([...files, "src/gone.ts"], root)).toEqual([
      { file: "src/a.ts", line: 1, text: `/* ${off} */` },
    ]);
  });
});
