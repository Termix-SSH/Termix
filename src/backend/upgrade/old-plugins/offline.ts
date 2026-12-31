/**
 * The old plugins file for servers with no internet: a plain tar of the
 * signed packages, <id>.tmxplug plus <id>.tmxplug.sig each, published with
 * the release. Put in the data folder, or picked on the admin page, it
 * stands in for the registry. Every package still has its signature checked
 * the same way as a download.
 */

import fs from "node:fs";
import path from "node:path";
import * as tar from "tar";
import { pluginLogger } from "../../logging/logger.js";
import { getErrorMessage } from "../../utils/error-message.js";

const OFFLINE_FILE_PATTERN = /^termix-old-plugins.*\.tar$/;
export const OFFLINE_FILE_NAME = "termix-old-plugins.tar";
/** Far more than the 60 packages need, small enough to read in one go. */
export const MAX_OFFLINE_BYTES = 256 * 1024 * 1024;

export interface OfflinePackage {
  buffer: Buffer;
  signature: string;
}

/** The newest old plugins file in the data folder, or null. */
export function findOfflineFile(dataDir: string): string | null {
  let names: string[];
  try {
    names = fs.readdirSync(dataDir);
  } catch {
    return null;
  }
  const found = names
    .filter((name) => OFFLINE_FILE_PATTERN.test(name))
    .map((name) => path.join(dataDir, name))
    .filter((file) => {
      try {
        const stats = fs.statSync(file);
        return stats.isFile() && stats.size <= MAX_OFFLINE_BYTES;
      } catch {
        return false;
      }
    })
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return found[0] ?? null;
}

/**
 * The packages in an old plugins file, by plugin id. Entries without a
 * signature are left out. Throws when the file is not a tar.
 */
export function readOfflineFile(buffer: Buffer): Map<string, OfflinePackage> {
  const files = new Map<string, Buffer>();
  for (const entry of tar.entriesSync(buffer, { strict: true })) {
    if (entry.type !== "File") continue;
    const name = path.posix.basename(entry.path.replace(/\\/g, "/"));
    files.set(name, Buffer.from(entry.bytes()));
  }
  const out = new Map<string, OfflinePackage>();
  for (const [name, bytes] of files) {
    const match = /^([a-z0-9][a-z0-9-]*)\.tmxplug$/.exec(name);
    const signature = match && files.get(`${name}.sig`);
    if (!match || !signature) continue;
    out.set(match[1], { buffer: bytes, signature: signature.toString("utf8") });
  }
  return out;
}

/** Reads the file in the data folder, if there is a usable one. */
export function loadOfflinePackages(
  dataDir: string,
): Map<string, OfflinePackage> | null {
  const file = findOfflineFile(dataDir);
  if (!file) return null;
  try {
    return readOfflineFile(fs.readFileSync(file));
  } catch (error) {
    pluginLogger.warn(
      `Could not read ${path.basename(file)}, put it in the data folder again: ${getErrorMessage(error)}`,
      { operation: "old_plugins_restore" },
    );
    return null;
  }
}
