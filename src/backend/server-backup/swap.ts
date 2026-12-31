/**
 * Puts restored data in place, before anything of this server reads the data
 * folder. What was there is kept until the restored server started once. When
 * it fails to start three times, the old data comes back.
 *
 * A backup is unpacked to DATA_DIR/.restore/new first. Each step here can be
 * cut off at any moment and goes on at the next start. Runs from the Docker
 * entrypoint too, so this file only uses Node's own modules.
 */

import fs from "node:fs";
import path from "node:path";

const DIR = ".restore";
const STATE = "state.json";
const FAILED = "failed.json";
const MAX_TRIES = 3;

/** The database under each name an older or newer Termix gives it. */
const DATABASE_FILES = [
  "db.sqlite",
  "db.sqlite.encrypted",
  "db.sqlite.encrypted.meta",
  "db.sqlite.pages",
  "db.sqlite.pages-wal",
  "db.sqlite.pages-shm",
  "db.sqlite.pages.lock",
  "db.sqlite.pages.source",
  "db.sqlite-wal",
  "db.sqlite-shm",
  "db.sqlite-journal",
];
/** Its owners are other users on this machine. Plugins get their files again. */
const OWNER_FILES = [".plugin-data-owners.json"];

export interface RestoreNote {
  /** What the audit log says about it. */
  createdAt: string;
  version: string;
  file: string;
  users: number;
  hosts: number;
  /** Who asked: the first run screen or the recovery command. */
  by: string;
  ipAddress?: string;
}

interface SwapState {
  step: "ready" | "trying" | "undoing";
  tries: number;
  /** Everything that comes from the backup or has to make room. */
  names: string[];
  /** Which of them were there before. Known once the swap is undone. */
  hadBefore?: string[];
  /** The rows went into a Postgres or MySQL database. */
  remote: boolean;
  /** Keep the replaced data after a good start, since there was some. */
  keepOld: boolean;
  note: RestoreNote;
}

const restoreDir = (dataDir: string) => path.join(dataDir, DIR);

function readState(dataDir: string): SwapState | null {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(restoreDir(dataDir), STATE), "utf8"),
    ) as SwapState;
  } catch {
    return null;
  }
}

function writeJson(file: string, value: unknown): void {
  const temp = `${file}.tmp`;
  const handle = fs.openSync(temp, "w", 0o600);
  try {
    fs.writeFileSync(handle, JSON.stringify(value));
    fs.fsyncSync(handle);
  } finally {
    fs.closeSync(handle);
  }
  fs.renameSync(temp, file);
}

const writeState = (dataDir: string, state: SwapState) =>
  writeJson(path.join(restoreDir(dataDir), STATE), state);

const exists = (file: string) => {
  try {
    fs.lstatSync(file);
    return true;
  } catch {
    return false;
  }
};

/** From now on the next start uses what is in .restore/new. */
export function markReady(
  dataDir: string,
  options: {
    remote: boolean;
    keepOld: boolean;
    note: RestoreNote;
    /** What is in the data folder now and has to make room. */
    replaces: string[];
  },
): void {
  const { replaces, ...state } = options;
  const fresh = path.join(restoreDir(dataDir), "new");
  const names = new Set([
    ...fs.readdirSync(fresh),
    ...replaces,
    ...OWNER_FILES,
    ...(options.remote ? [] : DATABASE_FILES),
  ]);
  fs.rmSync(path.join(restoreDir(dataDir), FAILED), { force: true });
  writeState(dataDir, {
    step: "ready",
    tries: 0,
    names: [...names],
    ...state,
  });
}

export function cancelRestore(dataDir: string): void {
  fs.rmSync(path.join(restoreDir(dataDir), STATE), { force: true });
}

/** Whether a restore waits for a restart, or runs its first starts. */
export const restoreWaits = (dataDir: string) => readState(dataDir) !== null;

const placedDir = (dataDir: string) => path.join(restoreDir(dataDir), "placed");
const wasPlaced = (dataDir: string, name: string) =>
  exists(path.join(placedDir(dataDir), name));
function notePlaced(dataDir: string, name: string): void {
  fs.mkdirSync(placedDir(dataDir), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(placedDir(dataDir), name), "");
}

function empty(dir: string): void {
  for (const name of fs.readdirSync(dir)) {
    fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  }
}

/** Renames, or copies when a folder is a mount of its own. */
function move(from: string, to: string): void {
  try {
    fs.renameSync(from, to);
    return;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== "EXDEV" && code !== "EBUSY") throw error;
  }
  const half = `${to}.half`;
  const into = exists(to) ? to : half;
  if (into === half) fs.rmSync(half, { recursive: true, force: true });
  else empty(to);
  fs.cpSync(from, into, {
    recursive: true,
    preserveTimestamps: true,
    verbatimSymlinks: true,
  });
  if (into === half) fs.renameSync(half, to);
  if (fs.lstatSync(from).isDirectory()) empty(from);
  try {
    fs.rmSync(from, { recursive: true, force: true });
  } catch {
    // The mount itself stays, empty.
  }
}

/** Without these a restored server cannot start. */
const needed = (name: string) =>
  name === ".env" || DATABASE_FILES.includes(name);

function putInPlace(dataDir: string, names: string[]): void {
  const fresh = path.join(restoreDir(dataDir), "new");
  const old = path.join(restoreDir(dataDir), "old");
  fs.mkdirSync(old, { recursive: true, mode: 0o700 });
  for (const name of names) {
    const live = path.join(dataDir, name);
    const next = path.join(fresh, name);
    const kept = path.join(old, name);
    // Its place was taken before the last start was cut off.
    if (!exists(next) && wasPlaced(dataDir, name)) continue;
    try {
      if (exists(live) && !exists(kept)) move(live, kept);
      if (!exists(next)) continue;
      notePlaced(dataDir, name);
      move(next, live);
    } catch (error) {
      if (needed(name)) throw error;
      // A read only mount, such as a certificate folder, keeps what it has.
      console.warn(
        `Restore: left ${name} as it is (${(error as NodeJS.ErrnoException).code})`,
      );
    }
  }
}

function putBack(dataDir: string, state: SwapState): void {
  const old = path.join(restoreDir(dataDir), "old");
  const bad = path.join(restoreDir(dataDir), "bad");
  const hadBefore = new Set(state.hadBefore);
  fs.mkdirSync(bad, { recursive: true, mode: 0o700 });
  for (const name of state.names) {
    const live = path.join(dataDir, name);
    const kept = path.join(old, name);
    // Gone from old means it is back already, from a start that was cut off.
    if (hadBefore.has(name) && !exists(kept)) continue;
    // Never replaced, so what is there is the old one. Except next to a
    // database: a log the restored one made must not end up in the old one.
    if (
      !hadBefore.has(name) &&
      !wasPlaced(dataDir, name) &&
      !DATABASE_FILES.includes(name)
    ) {
      continue;
    }
    try {
      if (exists(live)) {
        fs.rmSync(path.join(bad, name), { recursive: true, force: true });
        move(live, path.join(bad, name));
      }
      if (exists(kept)) move(kept, live);
    } catch (error) {
      if (needed(name)) throw error;
      console.warn(
        `Restore: could not put ${name} back (${(error as NodeJS.ErrnoException).code})`,
      );
    }
  }
}

function clear(dataDir: string): void {
  for (const name of ["new", "old", "bad", "placed", "work", STATE]) {
    try {
      fs.rmSync(path.join(restoreDir(dataDir), name), {
        recursive: true,
        force: true,
      });
    } catch {
      // A plugin may have closed a folder of its own. It is only in the way.
    }
  }
}

export type SwapResult = "none" | "swapped" | "trying" | "undone";

/**
 * Call before the data folder is read. `countTry` is for the server itself;
 * the entrypoint only moves files.
 */
export function applyRestore(
  dataDir: string,
  options: { countTry: boolean },
): SwapResult {
  const state = readState(dataDir);
  if (!state) return "none";
  if (state.step !== "undoing" && state.tries < MAX_TRIES) {
    const tries = state.tries + (options.countTry ? 1 : 0);
    const { step } = state;
    // Counted first, so files that cannot be moved do not block every start.
    writeState(dataDir, { ...state, tries });
    if (step === "trying") return "trying";
    putInPlace(dataDir, state.names);
    writeState(dataDir, { ...state, step: "trying", tries });
    return "swapped";
  }
  if (state.step !== "undoing") {
    const old = path.join(restoreDir(dataDir), "old");
    state.step = "undoing";
    state.hadBefore = exists(old) ? fs.readdirSync(old) : [];
    writeState(dataDir, state);
  }
  putBack(dataDir, state);
  // The rows in a remote database go once the old settings are loaded.
  if (!state.remote) finishUndo(dataDir);
  return "undone";
}

/** Whether a restored remote database still has to be emptied. */
export function needsRemoteUndo(dataDir: string): boolean {
  const state = readState(dataDir);
  return state?.step === "undoing" && state.remote;
}

export function finishUndo(dataDir: string): void {
  const state = readState(dataDir);
  if (state) {
    writeJson(path.join(restoreDir(dataDir), FAILED), state.note);
  }
  clear(dataDir);
}

/** The last restore whose server did not start, for the first run screen. */
export function failedRestore(dataDir: string): RestoreNote | null {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(restoreDir(dataDir), FAILED), "utf8"),
    ) as RestoreNote;
  } catch {
    return null;
  }
}

/** The restored server runs. Returns what to note about it, once. */
export function finishRestore(dataDir: string): RestoreNote | null {
  const state = readState(dataDir);
  if (state?.step !== "trying") return null;
  // It started well, so a problem below must never bring the old data back.
  writeState(dataDir, { ...state, tries: 0 });
  const old = path.join(restoreDir(dataDir), "old");
  if (state.keepOld && exists(old)) {
    const day = new Date()
      .toISOString()
      .slice(0, 19)
      .replace(/[^0-9]/g, "-");
    const target = path.join(dataDir, "backups", `replaced-${day}`);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    try {
      move(old, target);
    } catch (error) {
      fs.rmSync(`${target}.half`, { recursive: true, force: true });
      throw error;
    }
  }
  clear(dataDir);
  try {
    fs.rmSync(path.join(restoreDir(dataDir), FAILED), { force: true });
    fs.rmdirSync(restoreDir(dataDir));
  } catch {
    // Something is still in it, such as an upload.
  }
  return state.note;
}
