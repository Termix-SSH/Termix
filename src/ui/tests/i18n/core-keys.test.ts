import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import en from "@/locales/en.json";

// Core screens that call react-i18next directly read the root of en.json,
// so a key that only lives under features.<id> shows up as raw text.
const root = path.resolve(__dirname, "../..");

function files(dir: string, withFeatures = false): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === "tests" ||
        (entry.name === "features" && !withFeatures)
        ? []
        : files(full, withFeatures);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

function text(key: string): boolean {
  let at: unknown = en;
  for (const part of key.split(".")) {
    if (!at || typeof at !== "object" || !(part in at)) return false;
    at = (at as Record<string, unknown>)[part];
  }
  return typeof at === "string";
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

  // The app-api t reads features.<id> first and falls back to the root.
  // Screens outside a feature folder run as classic-layout.
  it("every literal key read through the app-api t is a string", () => {
    const missing: string[] = [];
    for (const file of files(root, true)) {
      const source = fs.readFileSync(file, "utf8");
      if (
        !/import \{[^}]*\buseTranslation\b[^}]*\} from "@\/app-api"/.test(
          source,
        )
      )
        continue;
      const rel = path.relative(root, file);
      const id = /^features\/([^/]+)\//.exec(rel)?.[1] ?? "classic-layout";
      for (const match of source.matchAll(/\bt\(\s*"([\w-]+\.[\w.-]*\w)"/g)) {
        const key = match[1];
        const found = [`features.${id}.${key}`, key].some(
          (full) => text(full) || text(`${full}_one`),
        );
        if (!found) missing.push(`${rel}: ${key}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
