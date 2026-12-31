/**
 * What happens before a newer Termix first opens a database an older one
 * used: SQLite gets one copy next to it, named with the old version, kept for
 * 30 days. Postgres and MySQL get one log line asking for a dump, since
 * Termix cannot copy those itself.
 */

import fs from "node:fs";
import path from "node:path";
import { databaseLogger } from "../logging/logger.js";
import { coreTimers } from "../schedule/timers.js";
import { getErrorMessage } from "../utils/error-message.js";
import { publishFile } from "../utils/sync-to-disk.js";

/** Written at the end of every good start. Older releases never wrote it. */
export const LAST_VERSION_KEY = "termix_last_version";
/** How long what an older version needs to start again is kept. */
export const COPY_KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
// Room left over after the copy, so the database itself can still save.
const SPARE_BYTES = 64 * 1024 * 1024;
const COPY_NAME = /^db-(.+)-backup\.sqlite(\.encrypted|\.pages)?(\.meta)?$/;

let seenOldVersion: string | null = null;

/** The older version this start found on the database, if any. */
export function upgradedFrom(): string | null {
  return seenOldVersion;
}

export interface VersionProbe {
  hasTable(name: string): boolean | Promise<boolean>;
  hasColumn(table: string, column: string): boolean | Promise<boolean>;
  setting(key: string): string | null | Promise<string | null>;
  /** Saves a setting that has no value yet. */
  addSetting(key: string, value: string): void | Promise<void>;
}

/**
 * Notes the old version before anything changes. The tables this version adds
 * would make a start that was cut off look like a newer one to the next.
 */
async function rememberOldVersion(
  probe: VersionProbe,
  version: string,
): Promise<void> {
  seenOldVersion = version;
  if (!(await probe.setting(LAST_VERSION_KEY)))
    await probe.addSetting(LAST_VERSION_KEY, version);
}

/**
 * The version that last ran on this database. Releases before 27.1 did not
 * record it, so those are told apart by tables and columns each one added or
 * dropped. Null for a database with nothing in it yet.
 */
export async function lastRunVersion(
  probe: VersionProbe,
): Promise<string | null> {
  if (!(await probe.hasTable("users"))) return null;
  const saved = await probe.setting(LAST_VERSION_KEY);
  if (saved) return saved;
  if (await probe.hasTable("sync_pending_host_settings")) return "26.12";
  if (await probe.hasTable("operation_runs")) return "26.11";
  // These two releases used the same schema and never stored a version.
  if (await probe.hasTable("shared_folder_auth_overrides"))
    return "26.10.6 or 26.11.0";
  return "26.10";
}

function versionParts(version: string): number[] {
  return version
    .split(/[.-]/)
    .slice(0, 3)
    .map((part) => Number.parseInt(part, 10) || 0);
}

/** Whether `stored` (a version or a release line like 26.12) is older. */
export function isOlderVersion(stored: string, current: string): boolean {
  const a = versionParts(stored);
  const b = versionParts(current);
  if (b.every((part) => part === 0)) return false;
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  }
  return false;
}

function safeVersion(version: string): string {
  return version.replace(/[^0-9A-Za-z.]/g, "_").slice(0, 40);
}

/** The copy's name for a database file, like db-26.12-backup.sqlite.encrypted. */
export function copyNameFor(file: string, oldVersion: string): string {
  const base = path.basename(file);
  const rest = base.startsWith("db.") ? base.slice(3) : base;
  return `db-${safeVersion(oldVersion)}-backup.${rest}`;
}

/** Removes copies older than COPY_KEEP_DAYS. Returns the names removed. */
export function removeOldCopies(dataDir: string, now = Date.now()): string[] {
  const removed: string[] = [];
  let names: string[];
  try {
    names = fs.readdirSync(dataDir);
  } catch {
    return removed;
  }
  for (const name of names) {
    if (!COPY_NAME.test(name)) continue;
    const full = path.join(dataDir, name);
    try {
      if (now - fs.statSync(full).mtimeMs < COPY_KEEP_DAYS * DAY_MS) continue;
      fs.rmSync(full, { force: true });
      removed.push(name);
    } catch {
      // gone already
    }
  }
  if (removed.length > 0) {
    databaseLogger.info(
      `Removed the database copy made before the update: ${removed.join(", ")}`,
      { operation: "db_upgrade_copy_removed" },
    );
  }
  return removed;
}

function freeBytes(dir: string): number | null {
  try {
    const stats = fs.statfsSync(dir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

interface CopyResult {
  status: "copied" | "kept" | "not-older" | "no-room" | "failed";
  oldVersion: string | null;
  file?: string;
}

interface CopyOptions {
  dataDir: string;
  file: string;
  probe: VersionProbe;
  copyLiveFile?: (target: string) => void;
  version?: string;
}

/**
 * Copies the SQLite database file (and its .meta) next to itself once, before
 * this version changes anything, when an older Termix used it last. Never
 * stops the start: a failed copy is logged.
 */
export async function copyBeforeUpgrade(
  options: CopyOptions,
): Promise<CopyResult> {
  removeOldCopies(options.dataDir);
  const current = options.version ?? process.env.VERSION ?? "unknown";
  const oldVersion = await lastRunVersion(options.probe);
  if (!oldVersion || !isOlderVersion(oldVersion, current)) {
    return { status: "not-older", oldVersion };
  }
  const result = copyOnce(options, oldVersion);
  await rememberOldVersion(options.probe, oldVersion);
  return result;
}

function copyOnce(options: CopyOptions, oldVersion: string): CopyResult {
  if (!fs.existsSync(options.file)) return { status: "not-older", oldVersion };
  const meta = `${options.file}.meta`;
  // Publish the database last. Its name marks the copy as complete.
  const files = fs.existsSync(meta) ? [meta, options.file] : [options.file];
  const target = path.join(
    options.dataDir,
    copyNameFor(options.file, oldVersion),
  );
  if (fs.existsSync(target))
    return { status: "kept", oldVersion, file: target };

  const size = files.reduce((sum, file) => sum + fs.statSync(file).size, 0);
  const free = freeBytes(options.dataDir);
  if (free !== null && free < size + SPARE_BYTES) {
    databaseLogger.warn(
      `Not enough free space to copy the database before the update from Termix ${oldVersion} (needs ${Math.ceil(size / 1048576)} MB). Make a copy of ${options.file} yourself before you use this version.`,
      { operation: "db_upgrade_copy_no_room", oldVersion, size, free },
    );
    return { status: "no-room", oldVersion };
  }
  let temp = "";
  try {
    for (const file of files) {
      const out = path.join(options.dataDir, copyNameFor(file, oldVersion));
      temp = `${out}.part`;
      if (options.copyLiveFile && file === options.file) {
        fs.rmSync(temp, { force: true });
        options.copyLiveFile(temp);
      } else {
        fs.copyFileSync(file, temp);
      }
      publishFile(temp, out);
    }
    const base = path.basename(options.file);
    const restoreMeta = files.includes(meta)
      ? ` Also put ${target}.meta back as ${path.basename(meta)}.`
      : "";
    // The SQLite conversion never writes db.sqlite.encrypted, so 26.12 just starts on it.
    const goBack =
      base === "db.sqlite.encrypted"
        ? `This version leaves ${base} as it was, so ${oldVersion} can start on it again and this copy is a spare.`
        : `To go back to ${oldVersion}, stop Termix and put this file back as ${base}.${restoreMeta}`;
    databaseLogger.info(
      `Copied the database from Termix ${oldVersion} to ${target} before the update. ${goBack} The copy is removed after ${COPY_KEEP_DAYS} days.`,
      { operation: "db_upgrade_copy", oldVersion, file: target },
    );
    return { status: "copied", oldVersion, file: target };
  } catch (error) {
    try {
      // Half a copy would keep a full disk full.
      fs.rmSync(temp, { force: true });
    } catch {
      // The next copy writes over it.
    }
    databaseLogger.warn(
      `Could not copy the database before the update from Termix ${oldVersion}: ${getErrorMessage(
        error,
      )}`,
      { operation: "db_upgrade_copy_failed", oldVersion },
    );
    return { status: "failed", oldVersion };
  }
}

/** One line for Postgres and MySQL, which Termix cannot copy. */
export async function noteRemoteUpgrade(
  dialect: "postgres" | "mysql",
  probe: VersionProbe,
  version = process.env.VERSION ?? "unknown",
): Promise<string | null> {
  const oldVersion = await lastRunVersion(probe);
  if (!oldVersion || !isOlderVersion(oldVersion, version)) return null;
  await rememberOldVersion(probe, oldVersion);
  const tool = dialect === "postgres" ? "pg_dump" : "mysqldump";
  const line = `This ${dialect === "postgres" ? "Postgres" : "MySQL"} database was last used by Termix ${oldVersion}. Termix cannot copy it for you, so make a dump with ${tool} now if you may want to go back to ${oldVersion}.`;
  databaseLogger.warn(line, { operation: "db_upgrade_dump_reminder" });
  return line;
}

/** Checks once a day for copies past their 30 days. */
export function startCopyCleanup(dataDir: string): void {
  coreTimers.every(DAY_MS, () => removeOldCopies(dataDir), {
    id: "old_copy_cleanup",
  });
}
