#!/usr/bin/env node
/**
 * Writes a .br file next to every script and stylesheet in the web build, for
 * nginx brotli_static. Runs before gzip, which removes the plain files.
 *
 *   node scripts/brotli-assets.mjs [folder]
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants } from "node:zlib";

export function brotliAssets(folder) {
  const entries = readdirSync(folder, { recursive: true, withFileTypes: true });
  let count = 0;
  for (const entry of entries) {
    if (!entry.isFile() || !/\.(js|mjs|css)$/.test(entry.name)) continue;
    const file = join(entry.parentPath, entry.name);
    const data = readFileSync(file);
    writeFileSync(
      `${file}.br`,
      brotliCompressSync(data, {
        params: {
          [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
          [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
          [constants.BROTLI_PARAM_SIZE_HINT]: data.length,
        },
      }),
    );
    count++;
  }
  return count;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const count = brotliAssets(process.argv[2] ?? "dist/assets");
  if (!count) {
    console.error("No files to compress");
    process.exit(1);
  }
  console.log(`Wrote ${count} brotli files`);
}
