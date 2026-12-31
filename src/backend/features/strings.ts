/**
 * A built-in feature's strings live in core's locale files under
 * features.<id>. The build copies that part next to the backend
 * (scripts/copy-feature-strings.cjs); from source they are read in place.
 */

import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

let localesDir: string | null = null;

/**
 * Where to look, in order. A checkout reads the live files (from src or
 * dist); a built image has only the copy next to this file.
 */
export function localeCandidates(dir: string): string[] {
  return [
    path.resolve(dir, "..", "..", "ui", "locales"),
    path.resolve(dir, "..", "..", "..", "..", "src", "ui", "locales"),
    path.join(dir, "locales"),
  ];
}

function findLocalesDir(): string {
  if (localesDir) return localesDir;
  const candidates = localeCandidates(here);
  localesDir =
    candidates.find((dir) => fs.existsSync(path.join(dir, "en.json"))) ??
    candidates[candidates.length - 1];
  return localesDir;
}

const parsed = new Map<string, Record<string, unknown> | null>();

/** The features in one locale file, or null. Exported for its test. */
export function readFeatures(file: string): Record<string, unknown> | null {
  if (parsed.has(file)) return parsed.get(file)!;
  let value: Record<string, unknown> | null = null;
  try {
    // The build gzips the translations.
    const text = fs.existsSync(file)
      ? fs.readFileSync(file, "utf8")
      : gunzipSync(fs.readFileSync(`${file}.gz`)).toString("utf8");
    const data = JSON.parse(text) as unknown;
    const features = (data as { features?: unknown })?.features;
    value =
      typeof features === "object" && features !== null
        ? (features as Record<string, unknown>)
        : null;
  } catch {
    // A missing or broken file falls back to the key.
  }
  parsed.set(file, value);
  return value;
}

/**
 * The strings of one feature in one locale file, like a plugin's own
 * en.json or translated/<file>.json. Null when there are none.
 */
export function featureLocale(id: string, file: string): unknown {
  if (!/^[a-zA-Z]{2,3}([_-][a-zA-Z0-9]{2,8})?$/.test(file)) return null;
  const name =
    file === "en"
      ? path.join(findLocalesDir(), "en.json")
      : path.join(findLocalesDir(), "translated", `${file}.json`);
  return readFeatures(name)?.[id] ?? null;
}
