#!/usr/bin/env node
/**
 * Builds the pages the phone app still opens as frames, from phone-frames/<id>
 * into a feature's mobile-frame folder in dist. Phones on 2.1 and older list
 * the homepage and alerts this way, and the web UI never loads them.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildBrowserBundle,
  buildTailwind,
} from "../packages/plugin-sdk/cli/commands/build.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const FRAMES_DIR = path.join(ROOT, "phone-frames");
const OUT = path.join(ROOT, "dist/backend/backend/features");

export function frameIds(from = FRAMES_DIR) {
  return fs
    .readdirSync(from, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

export async function buildPhoneFrame(id, outDir) {
  const from = path.join(FRAMES_DIR, id);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const bundle = path.join(outDir, "frontend.js");
  await buildBrowserBundle(
    path.join(from, "src/frontend/index.tsx"),
    bundle,
    outDir,
  );
  fs.rmSync(`${bundle}.map`);
  await buildTailwind(from, outDir);
  fs.cpSync(path.join(from, "locales"), path.join(outDir, "locales"), {
    recursive: true,
  });
}

export async function buildPhoneFrames(out = OUT) {
  for (const id of frameIds()) {
    await buildPhoneFrame(id, path.join(out, id, "mobile-frame"));
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await buildPhoneFrames();
}
