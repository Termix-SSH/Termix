import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import en from "@/locales/en.json";

// Core screens that call react-i18next directly read the root of en.json,
// so a key that only lives under features.<id> shows up as raw text.
const root = path.resolve(__dirname, "../..");

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === "tests" || entry.name === "features"
        ? []
        : files(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

function has(key: string): boolean {
  let at: unknown = en;
  for (const part of key.split(".")) {
    if (!at || typeof at !== "object" || !(part in at)) return false;
    at = (at as Record<string, unknown>)[part];
  }
  return true;
}

describe("core translation keys", () => {
  it("every literal key in core screens is in en.json", () => {
    const missing: string[] = [];
    for (const file of files(root)) {
      const text = fs.readFileSync(file, "utf8");
      if (!text.includes('from "react-i18next"')) continue;
      for (const match of text.matchAll(
        /\bt\(\s*"([\w-]+\.[\w.-]*\w)"(\s*,\s*"")?/g,
      )) {
        const key = match[1];
        if (match[2]) continue;
        if (has(key) || has(`${key}_one`)) continue;
        missing.push(`${path.relative(root, file)}: ${key}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
