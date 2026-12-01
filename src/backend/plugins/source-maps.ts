/**
 * Plugin source maps with every source filled in. A dependency that ships a
 * map without its sources leaves holes, and DevTools fetches each one from a
 * path like /plugin-assets/node_modules/..., which the frame's CSP refuses
 * and logs as an error. Plugins built with SDK 2.12.0 fill them in already;
 * this covers ones built before.
 */

import fs from "node:fs";

const MAX_CACHED = 50;
const cache = new Map<string, { mtimeMs: number; body: string }>();

export function fillSourceHoles(text: string): string {
  let map: { sources?: unknown; sourcesContent?: unknown };
  try {
    map = JSON.parse(text);
  } catch {
    return text;
  }
  if (!Array.isArray(map.sources)) return text;
  const given = Array.isArray(map.sourcesContent) ? map.sourcesContent : [];
  if (
    given.length === map.sources.length &&
    given.every((entry) => typeof entry === "string")
  ) {
    return text;
  }
  map.sourcesContent = map.sources.map((_, index) =>
    typeof given[index] === "string" ? given[index] : "",
  );
  return JSON.stringify(map);
}

/** The map at file with its holes filled, read again when it changes. */
export function readSourceMap(file: string): string {
  const { mtimeMs } = fs.statSync(file);
  const kept = cache.get(file);
  if (kept && kept.mtimeMs === mtimeMs) return kept.body;
  const body = fillSourceHoles(fs.readFileSync(file, "utf8"));
  if (cache.size >= MAX_CACHED) {
    cache.delete(cache.keys().next().value as string);
  }
  cache.set(file, { mtimeMs, body });
  return body;
}
