/**
 * The files of the data folder that go into a backup, next to the database.
 * Anything not known to be made again or to be a leftover goes in, so a
 * certificate someone put in a folder of their own is not lost.
 */

import fs from "node:fs";
import path from "node:path";
import { damaged } from "./problem.js";

export const RESTORE_DIR = ".restore";
/** A new SQLite file while a move to SQLite fills it. */
export const MOVE_DIR = ".move";
export const BACKUP_DIR = path.join("backups", "server");

/** Never in a backup, and never taken from one. */
const LEFT_OUT_NAMES = new Set([
  ".termix-sqlite-conversion",
  // Backups in a backup would double every time.
  "backups",
  RESTORE_DIR,
  MOVE_DIR,
  ".recovery",
  ".temp",
  "uploads",
  "lost+found",
]);
const LEFT_OUT = [
  // The database goes in as rows, and the settings file on its own.
  /^db\.sqlite/,
  /^db-.*\.sqlite/,
  /^\.env/,
  /^\.preupgrade-backup/,
  // Which Linux user runs which plugin on this one machine.
  /^\.plugin-uids\.json/,
  /^\.plugin-data-owners\.json/,
  // This machine's hold on the data folder.
  /^\.instance/,
  // Pictures a terminal showed, kept for a short time.
  /^termix-image/,
  /\.(part|tmp)$/,
  /\.tmp-/,
];

const MAX_PATH_BYTES = 4096;

export const isLeftOut = (topName: string) =>
  LEFT_OUT_NAMES.has(topName) ||
  LEFT_OUT.some((pattern) => pattern.test(topName));

/** Terminal recordings are in one, remote desktop ones in the other. */
const RECORDING_FOLDERS = new Set(["session_logs", "session_recordings"]);

/** Recordings are big, so they only go in when asked for. */
export const isRecording = (file: string) =>
  file.split("/").some((part) => RECORDING_FOLDERS.has(part));

export const isPluginCode = (file: string) => file.startsWith("plugins/");

export interface DataFile {
  /** From the data folder, with forward slashes. */
  path: string;
  full: string;
  size: number;
  mode: number;
  mtimeMs: number;
}

export async function* listDataFiles(
  dataDir: string,
  onSkip: (file: string) => void = () => {},
): AsyncGenerator<DataFile> {
  const root = path.resolve(dataDir);
  async function* walk(dir: string, prefix: string): AsyncGenerator<DataFile> {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      onSkip(prefix);
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const file = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (!prefix && isLeftOut(entry.name)) continue;
      if (entry.isDirectory()) {
        yield* walk(full, file);
      } else if (entry.isFile()) {
        try {
          assertSafePath(file);
          const stat = await fs.promises.lstat(full);
          yield {
            path: file,
            full,
            size: stat.size,
            mode: stat.mode & 0o777,
            mtimeMs: Math.trunc(stat.mtimeMs),
          };
        } catch {
          onSkip(file);
        }
      } else if (entry.isSymbolicLink()) {
        // A link could point anywhere, so it is named instead of followed.
        onSkip(file);
      }
    }
  }
  yield* walk(root, "");
}

/**
 * A path out of a backup has to stay in the folder it is put in: no "..",
 * nothing absolute, and on Windows no drive, stream or backslash either.
 */
export function assertSafePath(
  file: unknown,
  platform: NodeJS.Platform = process.platform,
): asserts file is string {
  const bad = () => damaged("The backup holds a file with an unsafe name");
  if (typeof file !== "string" || file.length === 0) throw bad();
  if (Buffer.byteLength(file) > MAX_PATH_BYTES || file.includes("\0")) {
    throw bad();
  }
  const parts = file.split("/");
  for (const part of parts) {
    if (part === "" || part === "." || part === "..") throw bad();
    // Windows also drops dots and spaces at the end, so ".. " would be "..".
    if (platform === "win32" && /[\\:*?"<>|]|[. ]$/.test(part)) throw bad();
  }
  if (isLeftOut(parts[0])) throw bad();
}

export function freeBytes(dir: string): number {
  // A folder that is not made yet will be on its parent's disk.
  let made = path.resolve(dir);
  while (!fs.existsSync(made) && path.dirname(made) !== made) {
    made = path.dirname(made);
  }
  try {
    const { bavail, bsize } = fs.statfsSync(made);
    return Number(bavail) * Number(bsize);
  } catch {
    return Infinity;
  }
}
