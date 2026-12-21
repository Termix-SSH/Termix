import path from "node:path";
import zlib from "node:zlib";
import * as tar from "tar";

const MAX_UNPACKED_BYTES = 512 * 1024 * 1024;

/**
 * Reads every copy of one file out of a .tmxplug (a gzipped tar) without
 * unpacking it to disk. Uses the same tar parser as the loader's unpack, so
 * pax and long-name headers resolve the same way, and only plain files count
 * because they are the only kind the unpack writes. Names compare
 * case-insensitively since a case-insensitive disk folds them together.
 */
export function readArtifactFiles(buffer: Buffer, wanted: string): Buffer[] {
  const archive = zlib.gunzipSync(buffer, {
    maxOutputLength: MAX_UNPACKED_BYTES,
  });
  const key = wanted.toLowerCase();
  const found: Buffer[] = [];
  for (const entry of tar.entriesSync(archive, { strict: true })) {
    const name = path.posix.normalize(entry.path.replace(/\\/g, "/"));
    if (entry.type !== "File" || name.toLowerCase() !== key) continue;
    found.push(Buffer.from(entry.bytes()));
  }
  return found;
}

/**
 * The manifest.json packed in a .tmxplug, parsed but not validated. An
 * archive with more than one is refused: the unpack keeps the last copy, so
 * whichever one this read the other could carry different capabilities.
 */
export function readArtifactManifest(buffer: Buffer): Record<string, unknown> {
  let copies: Buffer[];
  try {
    copies = readArtifactFiles(buffer, "manifest.json");
  } catch {
    throw new Error("the file is not a valid .tmxplug archive");
  }
  if (copies.length === 0) throw new Error("the archive has no manifest.json");
  if (copies.length > 1) {
    throw new Error("the archive has more than one manifest.json");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(copies[0].toString("utf8"));
  } catch {
    throw new Error("manifest.json is not valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("manifest.json is not an object");
  }
  return parsed as Record<string, unknown>;
}

/** Whether two capability lists name the same set, order ignored. */
export function sameCapabilities(
  a: readonly string[],
  b: readonly string[],
): boolean {
  const left = new Set(a);
  const right = new Set(b);
  if (left.size !== right.size) return false;
  for (const capability of left) if (!right.has(capability)) return false;
  return true;
}

const MIGRATION_FILE = /^\d{4}_[a-z0-9_]+\.sql$/;

/**
 * The migrations a .tmxplug ships for one dialect, by id (the file stem, as
 * the runner records it), with their SQL.
 */
export function listArtifactMigrations(
  buffer: Buffer,
  dialect: string,
): Map<string, string> {
  const archive = zlib.gunzipSync(buffer, {
    maxOutputLength: MAX_UNPACKED_BYTES,
  });
  const folder = `migrations/${dialect}/`;
  const found = new Map<string, string>();
  for (const entry of tar.entriesSync(archive, { strict: true })) {
    const name = path.posix.normalize(entry.path.replace(/\\/g, "/"));
    if (entry.type !== "File" || !name.startsWith(folder)) continue;
    const file = name.slice(folder.length);
    if (!MIGRATION_FILE.test(file)) continue;
    found.set(file.slice(0, -4), Buffer.from(entry.bytes()).toString("utf8"));
  }
  return found;
}
