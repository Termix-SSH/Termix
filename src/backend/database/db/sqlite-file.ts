import Database from "better-sqlite3";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { SystemCrypto } from "../../crypto/system-crypto.js";
import { DatabaseFileEncryption } from "../database-file-encryption.js";
import { assertDataDirIsNotMisconfigured, assertDataDirWritable } from "../data-dir-guard.js";
import { DatabaseMigration } from "../database-migration.js";
import { databaseLogger } from "../../logging/logger.js";
import { onDisk } from "../../utils/on-disk.js";
import { copyNameFor, LAST_VERSION_KEY } from "../../upgrade/before-upgrade.js";
import { assertDatabaseNotTooOld, sqliteVersionProbe } from "./upgrade-guard.js";

const require = createRequire(import.meta.url);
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

// SQLite reads URI settings once per process. Only the converter needs them.
// Pass the key and SQLite image on stdin. A SQLite error can contain the URI.
const convert = `
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");
try {
  const [modulePath, target] = process.argv.slice(1);
  const Database = require(modulePath);
  const input = fs.readFileSync(0);
  const source = new Database(input.subarray(32));
  source.pragma("temp_store = MEMORY");
  const uri = pathToFileURL(target);
  uri.searchParams.set("hexkey", input.subarray(0, 32).toString("hex"));
  source.prepare("VACUUM INTO ?").run(uri.href);
  source.close();
} catch {
  process.exitCode = 1;
}
`;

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

async function openExisting(file: string, key: Buffer) {
  try {
    return openKeyed(file, key);
  } catch (error) {
    if ((error as {code?: string}).code !== "SQLITE_NOTADB") throw error;
    for (const previous of await SystemCrypto.getInstance().getPreviousKeys("DATABASE_KEY")) {
      let database;
      try {
        database = openKeyed(file, previous);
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

function writeDatabase(file: string, key: Buffer, legacy?: Buffer) {
  const dir = path.dirname(file);
  const staging = path.join(dir, ".termix-sqlite-conversion");
  fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
  // A killed converter may still hold its file. Use a new name on each attempt.
  const temp = path.join(fs.mkdtempSync(path.join(staging, "attempt-")), "db");
  try {
    if (legacy) {
      const { bavail, bsize } = fs.statfsSync(dir);
      if (bavail * bsize < legacy.length * 1.1 + 4 * 1024 * 1024)
        throw new Error("Not enough space to convert the encrypted database.");
      const node = process.versions.electron ? process.env.TERMIX_CONVERSION_NODE : process.execPath;
      if (!node) throw new Error("The desktop database converter needs the bundled Node runtime.");
      const result = spawnSync(node, ["-e", convert, onDisk(require.resolve("better-sqlite3")), temp], {
        env: { ...process.env, SQLITE_USE_URI: "1" },
        input: Buffer.concat([key, legacy]), stdio: ["pipe", "ignore", "ignore"],
      });
      if (result.status !== 0) throw new Error("Could not convert the encrypted database. The original snapshot is intact.");
    } else {
      const empty = new Database(temp);
      try {
        empty.key(key);
        empty.pragma("user_version = 0");
      } finally {
        empty.close();
      }
    }
    const check = openKeyed(temp, key);
    try {
      if (check.pragma("integrity_check", { simple: true }) !== "ok")
        throw new Error("The converted database failed its integrity check.");
    } finally {
      check.close();
    }
    fs.chmodSync(temp, 0o600);
    fs.renameSync(temp, file);
  } finally {
    for (const entry of fs.readdirSync(staging, { withFileTypes: true })) {
      if (entry.isDirectory() && /^attempt-[A-Za-z0-9]{6}$/.test(entry.name)) {
        try {
          fs.rmSync(path.join(staging, entry.name), { recursive: true, force: true });
        } catch {
          // Windows can keep a killed converter's file open briefly.
        }
      }
    }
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

function publishDatabase(file: string, key: Buffer, legacy?: Buffer) {
  // SQLite releases this lock if conversion is killed. The lock holds no data.
  const lock = new Database(file + ".lock");
  try {
    lock.transaction(() => {
      if (fs.existsSync(file)) return;
      moveOrphans(file);
      writeDatabase(file, key, legacy);
    }).exclusive();
  } finally {
    lock.close();
  }
}

// Which 26.12 file the pages came from, so a trip back to 26.12 shows up.
const SOURCE = ".source";
const hashFile = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function markSource(file: string, snapshot: string, sha256 = hashFile(snapshot)) {
  try {
    const { size, mtimeMs } = fs.statSync(snapshot);
    fs.writeFileSync(file + SOURCE, JSON.stringify({ size, mtimeMs, sha256 }), { mode: 0o600 });
  } catch (error) {
    databaseLogger.warn("Could not note which 26.12 database was converted", { operation: "sqlite_source_mark", error });
  }
}

/** True when 26.12 saved its database again after it was converted. */
function snapshotChanged(file: string, snapshot: string): boolean {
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

/** Moves the pages aside as a dated copy, with its WAL folded in. Returns its name. */
async function setPagesAside(dir: string, file: string, key: Buffer): Promise<string> {
  let version = "27.1";
  try {
    const db = await openExisting(file, key);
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
  fs.rmSync(file + SOURCE, { force: true });
  return name;
}

/** Refuses a file from before 26.10 while nothing has been written yet. */
async function assertNotTooOld(source: string | Buffer): Promise<void> {
  const db = new Database(source);
  try {
    await assertDatabaseNotTooOld(sqliteVersionProbe(db));
  } finally {
    db.close();
  }
}

export async function openSqliteFile(dir: string, encrypted: boolean) {
  assertDataDirWritable(dir);
  const key = await SystemCrypto.getInstance().getDatabaseKey();
  const plain = path.join(dir, "db.sqlite");
  const snapshot = plain + ".encrypted";
  const file = encrypted ? plain + ".pages" : plain;
  let existed = fs.existsSync(file);
  const changed = existed && encrypted && snapshotChanged(file, snapshot);
  let legacy: Buffer | undefined;
  if (encrypted && (changed || !existed)) {
    if (fs.existsSync(snapshot)) {
      legacy = await DatabaseFileEncryption.decryptDatabaseToBuffer(snapshot);
      await assertNotTooOld(legacy);
    } else if (fs.existsSync(plain)) {
      await assertNotTooOld(plain);
    }
  }
  if (changed) {
    // Someone went back to 26.12 and used it. Its file is newer, so convert it
    // again rather than hide what was done there, and keep these pages.
    const aside = await setPagesAside(dir, file, key);
    databaseLogger.warn(
      `The 26.12 database (db.sqlite.encrypted) changed after it was converted, so it was used again. Converting it again. The database from before is kept as ${aside} for 30 days.`,
      { operation: "sqlite_snapshot_reconverted", aside },
    );
    existed = false;
  }
  let converted = false;
  if (!existed && encrypted) {
    if (!fs.existsSync(snapshot) && fs.existsSync(plain)) {
      const result = await new DatabaseMigration(dir).migrateDatabase();
      if (!result.success) throw new Error("Could not migrate the existing SQLite database.");
      if (fs.existsSync(snapshot)) legacy = await DatabaseFileEncryption.decryptDatabaseToBuffer(snapshot);
    }
    converted = legacy !== undefined;
    if (!converted) assertDataDirIsNotMisconfigured(dir);
    publishDatabase(file, key, legacy);
    if (converted) markSource(file, snapshot);
    if (converted) databaseLogger.info(
      "Converted the SQLite database. db.sqlite.encrypted is left as it was, so 26.12 can still start on it with the data from before conversion.",
      { operation: "sqlite_snapshot_converted" },
    );
  } else if (!encrypted && !existed) {
    if (fs.existsSync(plain + ".pages") || fs.existsSync(snapshot))
      throw new Error("The data directory holds an encrypted database. Enable DB_FILE_ENCRYPTION to open it.");
    assertDataDirIsNotMisconfigured(dir);
  }
  const db = encrypted ? await openExisting(file, key) : new Database(file);
  try {
    db.pragma("temp_store = MEMORY");
    // 26.12 loads a plain db.sqlite into memory, which fails for a WAL file.
    db.pragma(`journal_mode = ${encrypted ? journalMode(dir) : "DELETE"}`);
    db.pragma("synchronous = FULL");
    return { db, file, snapshot: converted ? snapshot : undefined, isNew: !existed && !converted };
  } catch (error) {
    db.close();
    throw error;
  }
}
