import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { databaseLogger } from "../../logging/logger.js";
import { onDisk } from "../../utils/on-disk.js";
import {
  isEncryptedDatabaseFile,
  readEncryptedFile,
  wrongKeyError,
  type EncryptedFile,
} from "../database-file-encryption.js";

const require = createRequire(import.meta.url);
const MB = 1024 * 1024;
const WRONG_KEY = 2;
const DISK_FULL = 3;

/**
 * Copies a database of 26.12 or older into one with encrypted pages.
 *
 * A process of its own, since SQLite reads its URI setting once per process
 * and only this needs it, and so its memory is gone again before the upgrade
 * goes on. The database is opened in pieces into one block of memory: it is
 * never on the disk unencrypted. SQLite copies that block, so for a moment
 * this needs twice the size of the database.
 *
 * Keys come on stdin, and errors only as exit codes: one from SQLite can hold
 * the URI with the key.
 */
const convert = `
const crypto = require("node:crypto");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");

function open({ file, iv, tag, offset, size }, key) {
  const opener = crypto.createDecipheriv("aes-256-gcm", Buffer.from(key, "hex"), Buffer.from(iv, "hex"), { authTagLength: 16 });
  opener.setAuthTag(Buffer.from(tag, "hex"));
  const plain = Buffer.allocUnsafeSlow(size);
  const piece = Buffer.allocUnsafeSlow(1024 * 1024);
  const handle = fs.openSync(file, "r");
  for (let at = 0; at < size; ) {
    const read = fs.readSync(handle, piece, 0, Math.min(piece.length, size - at), offset + at);
    if (read === 0) throw new Error("The file ends early");
    at += opener.update(piece.subarray(0, read)).copy(plain, at);
  }
  fs.closeSync(handle);
  try {
    opener.final();
    return plain;
  } catch {
    return null;
  }
}

try {
  const { driver, sealed, plain, keys, target } = JSON.parse(fs.readFileSync(0, "utf8"));
  const Database = require(driver);
  let source;
  if (sealed) {
    let bytes = null;
    for (const key of keys) bytes ??= open(sealed, key);
    if (!bytes) process.exit(${WRONG_KEY});
    source = new Database(bytes);
    bytes.buffer.transfer(0);
  } else {
    source = new Database(plain, { fileMustExist: true });
  }
  source.pragma("temp_store = MEMORY");
  const uri = pathToFileURL(target);
  uri.searchParams.set("hexkey", keys[0]);
  source.prepare("VACUUM INTO ?").run(uri.href);
  source.close();
} catch (error) {
  process.exitCode = error?.code === "SQLITE_FULL" || error?.code === "ENOSPC" ? ${DISK_FULL} : 1;
}
`;

/** keys: the one the new file gets, then older ones that may open the source. */
export function convertDatabase(source: string, target: string, keys: Buffer[]): void {
  const sealed: EncryptedFile | undefined = isEncryptedDatabaseFile(source) || source.endsWith(".encrypted")
    ? readEncryptedFile(source)
    : undefined;
  const { size } = fs.statSync(source);
  const { bavail, bsize } = fs.statfsSync(path.dirname(target));
  const needs = Math.ceil((size * 1.1) / MB) + 4;
  const noSpace = `Not enough space to convert the encrypted database. It needs about ${needs} MB free in ${path.dirname(source)}. Nothing was changed.`;
  if (bavail * bsize < needs * MB) throw new Error(noSpace);
  const node = process.versions.electron ? process.env.TERMIX_CONVERSION_NODE : process.execPath;
  if (!node) throw new Error("The desktop database converter needs the bundled Node runtime.");
  const result = spawnSync(node, ["-e", convert], {
    env: { ...process.env, SQLITE_USE_URI: "1" },
    input: JSON.stringify({
      driver: onDisk(require.resolve("better-sqlite3")),
      sealed,
      plain: sealed ? undefined : source,
      keys: keys.map((key) => key.toString("hex")),
      target,
    }),
    stdio: ["pipe", "ignore", "ignore"],
  });
  if (result.status === 0) return;
  if (result.status === WRONG_KEY) throw wrongKeyError(source);
  if (result.status === DISK_FULL) throw new Error(noSpace);
  // Linux ends a process this way when the memory runs out.
  if (result.signal === "SIGKILL") {
    throw new Error(
      `The database could not be converted: the converter was stopped, most likely because the memory ran out. It needs about ${Math.ceil((size * 2) / MB) + 50} MB for a moment. Nothing was changed.`,
    );
  }
  throw new Error("Could not convert the encrypted database. The original file is intact.");
}

// Which 26.12 file the pages came from, so a trip back to 26.12 shows up.
const SOURCE = ".source";

function hashFile(file: string): string {
  const hash = crypto.createHash("sha256");
  const piece = Buffer.allocUnsafe(MB);
  const handle = fs.openSync(file, "r");
  try {
    for (let read; (read = fs.readSync(handle, piece)) > 0; ) hash.update(piece.subarray(0, read));
  } finally {
    fs.closeSync(handle);
  }
  return hash.digest("hex");
}

export function markSource(file: string, snapshot: string, sha256 = hashFile(snapshot)): void {
  try {
    const { size, mtimeMs } = fs.statSync(snapshot);
    fs.writeFileSync(file + SOURCE, JSON.stringify({ size, mtimeMs, sha256 }), { mode: 0o600 });
  } catch (error) {
    databaseLogger.warn("Could not note which 26.12 database was converted", { operation: "sqlite_source_mark", error });
  }
}

export const forgetSource = (file: string): void => fs.rmSync(file + SOURCE, { force: true });

/** True when 26.12 saved its database again after it was converted. */
export function snapshotChanged(file: string, snapshot: string): boolean {
  if (!fs.existsSync(snapshot)) return false;
  let mark: { size?: number; mtimeMs?: number; sha256?: string };
  try {
    mark = JSON.parse(fs.readFileSync(file + SOURCE, "utf8"));
  } catch {
    // Converted before this check existed: start watching from now.
    markSource(file, snapshot);
    return false;
  }
  const { size, mtimeMs } = fs.statSync(snapshot);
  if (size === mark.size && mtimeMs === mark.mtimeMs) return false;
  const sha256 = hashFile(snapshot);
  if (sha256 !== mark.sha256) return true;
  markSource(file, snapshot, sha256);
  return false;
}
