import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { brotliDecompressSync } from "node:zlib";
// @ts-expect-error plain JavaScript build script
import { brotliAssets } from "./brotli-assets.mjs";

let root: string | null = null;

afterEach(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true });
  root = null;
});

describe("brotliAssets", () => {
  it("writes a .br next to scripts and styles only, the same each time", () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "brotli-"));
    const code = "export const name = 'termix';\n".repeat(200);
    fs.mkdirSync(path.join(root, "chunks"));
    fs.writeFileSync(path.join(root, "chunks", "app.js"), code);
    fs.writeFileSync(path.join(root, "app.css"), "body { margin: 0 }");
    fs.writeFileSync(path.join(root, "worker.mjs"), code);
    fs.writeFileSync(path.join(root, "engine.wasm"), "binary");

    expect(brotliAssets(root)).toBe(3);

    const packed = fs.readFileSync(path.join(root, "chunks", "app.js.br"));
    expect(brotliDecompressSync(packed).toString()).toBe(code);
    expect(packed.length).toBeLessThan(code.length / 10);
    expect(fs.existsSync(path.join(root, "app.css.br"))).toBe(true);
    expect(fs.existsSync(path.join(root, "engine.wasm.br"))).toBe(false);

    brotliAssets(root);
    expect(fs.readFileSync(path.join(root, "chunks", "app.js.br"))).toEqual(
      packed,
    );
  });
});
