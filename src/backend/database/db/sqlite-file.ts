import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { SystemCrypto } from "../../crypto/system-crypto.js";
import { assertDataDirIsNotMisconfigured, assertDataDirWritable } from "../data-dir-guard.js";
import { databaseLogger } from "../../logging/logger.js";
import { publishFile, setModeIfSupported } from "../../utils/sync-to-disk.js";
import { copyNameFor, LAST_VERSION_KEY } from "../../upgrade/before-upgrade.js";
import { assertDatabaseNotTooOld, sqliteVersionProbe } from "./upgrade-guard.js";
import { convertDatabase, forgetSource, markSource, snapshotChanged } from "./sqlite-convert.js";

const localLinuxFilesystems = new Set([
  0xef53, 0x58465342, 0x9123683e, 0x794c7630, 0x01021994, 0x2fc12fc1,
]);

function journalMode(dir: string): "WAL" | "DELETE" {
  if (process.platform === "linux") {
    return localLinuxFilesystems.has(fs.statfsSync(dir).type >>> 0)
      ? "WAL" : "DELETE";
  }
  if (process.platform === "win32") {
    const root = path.parse(fs.realpathSync(dir)).root;
    if (!/^[A-Z]:/i.test(root)) return "DELETE";
    const shell = path.join(process.env["SystemRoot"] || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const result = spawnSync(shell, ["-NoProfile", "-NonInteractive", "-Command",
      `([IO.DriveInfo]::new('${root[0]}')).DriveType`], { encoding: "utf8", timeout: 5000, windowsHide: true });
    return result.stdout?.trim() === "Fixed" ? "WAL" : "DELETE";
  }
  if (process.platform === "darwin") {
    const mount = spawnSync("/usr/bin/stat", ["-f", "%m", dir], { encoding: "utf8" });
    const local = spawnSync("/sbin/mount", ["-t", "apfs,hfs"], { encoding: "utf8" });
    return mount.status === 0 && local.stdout?.includes(` on ${mount.stdout.trim()} (`) ? "WAL" : "DELETE";
  }
  return "DELETE";
}

function openKeyed(file: string, key: Buffer) {
  if (fs.statSync(file).size === 0) throw new Error("The encrypted database is empty.");
  const database = new Database(file, { fileMustExist: true });
  try {
    database.key(key);
    database.prepare("SELECT count(*) FROM sqlite_schema").get();
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

/** keys: the one in use now, then the ones it replaced. */
function openExisting(file: string, [key, ...previous]: Buffer[]) {
  try {
    return openKeyed(file, key);
  } catch (error) {
    if ((error as {code?: string}).code !== "SQLITE_NOTADB") throw error;
    for (const old of previous) {
      let database;
      try {
        database = openKeyed(file, old);
      } catch (candidateError) {
        if ((candidateError as {code?: string}).code === "SQLITE_NOTADB") continue;
        throw candidateError;
      }
      try {
        database.pragma("journal_mode = DELETE");
        database.rekey(key);
      } finally {
        database.close();
      }
      return openKeyed(file, key);
    }
    throw new Error("Cannot open the encrypted database. Check DATABASE_KEY.", { cause: error });
  }
}

const STAGING = ".termix-sqlite-conversion";

/** Makes the new file next to its final place and checks it. Returns where it is. */
async function stageDatabase(dir: string, keys: Buffer[], source?: string): Promise<string> {
  const staging = path.join(dir, STAGING);
  fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
  // A killed converter may still hold its file. Use a new name on each attempt.
  const temp = path.join(fs.mkdtempSync(path.join(staging, "attempt-")), "db");
  if (source) {
    convertDatabase(source, temp, keys);
  } else {
    const empty = new Database(temp);
    try {
      empty.key(keys[0]);
      empty.pragma("user_version = 0");
    } finally {
      empty.close();
    }
  }
  const check = openKeyed(temp, keys[0]);
  try {
    // Refused while only this copy was written.
    await assertDatabaseNotTooOld(sqliteVersionProbe(check));
    if (check.pragma("integrity_check", { simple: true }) !== "ok")
      throw new Error("The converted database failed its integrity check.");
  } finally {
    check.close();
  }
  setModeIfSupported(temp, 0o600);
  return temp;
}

function clearStaging(dir: string) {
  const staging = path.join(dir, STAGING);
  if (!fs.existsSync(staging)) return;
  for (const entry of fs.readdirSync(staging, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^attempt-[A-Za-z0-9]{6}$/.test(entry.name)) continue;
    try {
      fs.rmSync(path.join(staging, entry.name), { recursive: true, force: true });
    } catch {
      // Windows can keep a killed converter's file open briefly.
    }
  }
  try {
    fs.rmdirSync(staging);
  } catch {
    // Something is still in it.
  }
}

// A WAL or shared memory file without its database belongs to a file that was
// moved away. SQLite would replay it into the new database, so move it aside.
function moveOrphans(file: string) {
  for (const suffix of ["-wal", "-shm"]) {
    if (!fs.existsSync(file + suffix)) continue;
    fs.renameSync(file + suffix, `${file}${suffix}.orphan`);
    databaseLogger.warn(`Moved ${path.basename(file)}${suffix} aside since its database is gone`, {
      operation: "sqlite_orphan_moved",
    });
  }
}

/**
 * Puts the encrypted pages in place, from an older database when there is one.
 * `again` also when there are pages already: those become a dated copy, whose
 * name comes back. A start cut off anywhere in here begins again.
 */
async function publishDatabase(dir: string, file: string, keys: Buffer[], source: string | undefined, again: boolean) {
  // SQLite releases this lock if conversion is killed. The lock holds no data.
  const lock = new Database(file + ".lock");
  try {
    lock.exec("BEGIN EXCLUSIVE");
    if (fs.existsSync(file) && !again) return undefined;
    try {
      const made = await stageDatabase(dir, keys, source);
      const aside = again ? setPagesAside(dir, file, keys) : undefined;
      moveOrphans(file);
      publishFile(made, file);
      return aside;
    } finally {
      clearStaging(dir);
    }
  } finally {
    lock.close();
  }
}

/** Moves the pages aside as a dated copy, with its WAL folded in. Returns its name. */
function setPagesAside(dir: string, file: string, keys: Buffer[]): string {
  let version = "27.1";
  try {
    const db = openExisting(file, keys);
    try {
      const saved = db.prepare("SELECT value FROM settings WHERE key = ?").pluck().get(LAST_VERSION_KEY);
      if (typeof saved === "string" && saved) version = saved;
    } catch {
      // No settings table yet.
    }
    try {
      db.pragma("journal_mode = DELETE");
    } finally {
      db.close();
    }
  } catch (error) {
    databaseLogger.warn("Could not open the database before setting it aside", { operation: "sqlite_set_aside", error });
  }
  let name = copyNameFor(file, version);
  for (let n = 2; fs.existsSync(path.join(dir, name)); n++) name = copyNameFor(file, `${version}.${n}`);
  const target = path.join(dir, name);
  fs.renameSync(file, target);
  for (const suffix of ["-wal", "-shm"]) {
    if (fs.existsSync(file + suffix)) fs.renameSync(file + suffix, target + suffix);
  }
  // Old copies are removed 30 days after their date, so date it now.
  const now = new Date();
  fs.utimesSync(target, now, now);
  forgetSource(file);
  return name;
}

const hasData = (file: string) => fs.existsSync(file) && fs.statSync(file).size > 0;

/** After encryption: its name must be free, or a start without encryption would open it. */
function setPlainAside(plain: string) {
  const kept = `${plain}.migrated-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  fs.renameSync(plain, kept);
  databaseLogger.warn(
    `The database is encrypted now. The unencrypted one is kept as ${path.basename(kept)}. Delete it once everything works.`,
    { operation: "sqlite_plain_encrypted", kept },
  );
}

/** Makes sure the encrypted pages are there. Returns what they were made from. */
async function ensurePages(dir: string, file: string, keys: Buffer[]): Promise<"kept" | "converted" | "encrypted" | "new"> {
  const plain = path.join(dir, "db.sqlite");
  const snapshot = plain + ".encrypted";
  const existed = fs.existsSync(file);
  if (existed && !snapshotChanged(file, snapshot)) {
    // Both are left when the start that made the pages was cut off.
    clearStaging(dir);
    if (!fs.existsSync(snapshot) && hasData(plain)) setPlainAside(plain);
    return "kept";
  }
  if (fs.existsSync(snapshot)) {
    const aside = await publishDatabase(dir, file, keys, snapshot, existed);
    markSource(file, snapshot);
    // Someone went back to 26.12 and used it. Its file is newer, so convert it
    // again rather than hide what was done there, and keep these pages.
    if (aside) databaseLogger.warn(
      `The 26.12 database (db.sqlite.encrypted) changed after it was converted, so it was used again and is converted again. The database from before is kept as ${aside} for 30 days.`,
      { operation: "sqlite_snapshot_reconverted", aside },
    );
    databaseLogger.info(
      "Converted the SQLite database. db.sqlite.encrypted is left as it was, so 26.12 can still start on it with the data from before conversion.",
      { operation: "sqlite_snapshot_converted" },
    );
    return "converted";
  }
  if (hasData(plain)) {
    await publishDatabase(dir, file, keys, plain, false);
    setPlainAside(plain);
    return "encrypted";
  }
  assertDataDirIsNotMisconfigured(dir);
  await publishDatabase(dir, file, keys, undefined, false);
  return "new";
}

function assertPlainIsRight(dir: string, plain: string) {
  if (fs.existsSync(plain)) return;
  if (fs.existsSync(plain + ".pages") || fs.existsSync(plain + ".encrypted"))
    throw new Error("The data directory holds an encrypted database. Enable DB_FILE_ENCRYPTION to open it.");
  assertDataDirIsNotMisconfigured(dir);
}

export async function openSqliteFile(dir: string, encrypted: boolean) {
  assertDataDirWritable(dir);
  const crypto = SystemCrypto.getInstance();
  const keys = [await crypto.getDatabaseKey(), ...(await crypto.getPreviousKeys("DATABASE_KEY"))];
  const plain = path.join(dir, "db.sqlite");
  const file = encrypted ? plain + ".pages" : plain;
  let isNew = !encrypted && !fs.existsSync(plain);
  let snapshot: string | undefined;
  if (encrypted) {
    const pages = await ensurePages(dir, file, keys);
    isNew = pages === "new";
    if (pages === "converted") snapshot = plain + ".encrypted";
  } else {
    assertPlainIsRight(dir, plain);
  }
  const db = encrypted ? openExisting(file, keys) : new Database(file);
  try {
    db.pragma("temp_store = MEMORY");
    // 26.12 loads a plain db.sqlite into memory, which fails for a WAL file.
    db.pragma(`journal_mode = ${encrypted ? journalMode(dir) : "DELETE"}`);
    db.pragma("synchronous = FULL");
    return { db, file, snapshot, isNew };
  } catch (error) {
    db.close();
    throw error;
  }
}
