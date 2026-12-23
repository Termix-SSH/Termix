import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// navigator.clipboard is missing on plain HTTP; the SDK helpers fall back.
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("clipboard use", () => {
  it("goes through the SDK helpers, not navigator.clipboard", () => {
    const raw = ["credential", "hosts", "settings", "shell", "sidebar"]
      .flatMap((name) => sources(join(__dirname, "../..", name)))
      .filter((path) =>
        /navigator\.clipboard\s*\??\.\s*(writeText|readText)\(/.test(
          readFileSync(path, "utf8"),
        ),
      );
    expect(raw).toEqual([]);
  });
});
