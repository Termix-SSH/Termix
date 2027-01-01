/**
 * Brings a backup back. The whole file is checked before anything is written.
 * Then everything is unpacked next to the live data, and the next start puts
 * it in place (swap.ts). Only the rows of a Postgres or MySQL database go in
 * right away, in one step at the very end of reading them.
 */

import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { SystemCrypto } from "../crypto/system-crypto.js";
import type { DatabaseDialect } from "../database/db/dialect.js";
import type { PortableDatabase } from "../database/repositories/database-context.js";
import { makeTreeReadable } from "../plugins/readable-tree.js";
import { isOlderVersion } from "../upgrade/before-upgrade.js";
import { setModeIfSupported, syncFile } from "../utils/sync-to-disk.js";
import { freeBytes, isLeftOut, RESTORE_DIR } from "./files.js";
import { keyId, mergeSettingsFile } from "./keys.js";
import type { BackupStart } from "./make-backup.js";
import { backupKey, checkBackup, walkBackup } from "./open-backup.js";
import type { BackupEntry, CheckedBackup } from "./open-backup.js";
import { BackupProblem } from "./problem.js";
import {
  openRemoteSession,
  remoteFlavor,
  type RemoteDialect,
  type RemoteSession,
} from "./remote-session.js";
import { makeRemoteTables, makeSqliteTables } from "./schema-now.js";
import { cancelRestore, markReady, restoreWaits } from "./swap.js";
import {
  dropTermixTables,
  openRemoteWriter,
  openSqliteWriter,
  type DatabaseWriter,
  type LeftOut,
  type TableMode,
} from "./write-database.js";

/** Kept free, so a full disk never comes from a restore. */
const SPARE_BYTES = 64 * 1024 * 1024;

export interface RestoreOptions {
  dataDir: string;
  file: string;
  passphrase: string;
  /** For a backup without its key, when this server has another one. */
  encryptionKey?: string;
  version: string;
  desktop: boolean;
  dialect: DatabaseDialect;
  /** The connection to Postgres or MySQL. */
  db?: unknown;
  /** Whether this server is in use. Asked again right before the swap. */
  inUse: () => Promise<boolean>;
  /** Replace a server that is in use. Its data is kept in backups/. */
  replace?: boolean;
  by: string;
  ipAddress?: string;
  /**
   * It failed after a Postgres or MySQL database was cleared for it. The next
   * start makes the empty tables again.
   */
  onCleared?: () => void;
  signal?: AbortSignal;
  onProgress?: (step: "checking" | "restoring", percent: number) => void;
}

export interface RestoreResult {
  start: BackupStart;
  users: number;
  hosts: number;
  files: number;
  /** What the new database has no place for, from another type of database. */
  leftOut: LeftOut[];
}

/** The key that opens the passwords in the backup, or null for this server's own. */
async function chooseKey(
  backup: CheckedBackup,
  given: string | undefined,
): Promise<string | null> {
  const wanted = backup.start.encryptionKeyId;
  const system = SystemCrypto.getInstance();
  const own = await system.getEncryptionKey();
  if (keyId(own) === wanted) {
    return (await system.isExternalSecret("ENCRYPTION_KEY"))
      ? null
      : own.toString("hex");
  }
  if (process.env.TERMIX_REQUIRE_EXTERNAL_SECRETS === "true") {
    throw new BackupProblem(
      "wrongKey",
      "This server takes its keys from outside. Set ENCRYPTION_KEY to the key of the backed up server and restart first",
    );
  }
  const key = backup.encryptionKey ?? given?.trim();
  if (!key) {
    throw new BackupProblem(
      "keyNeeded",
      "The backup was made without its ENCRYPTION_KEY, so that key is needed",
    );
  }
  if (
    !/^[0-9a-f]{64}$/i.test(key) ||
    keyId(Buffer.from(key, "hex")) !== wanted
  ) {
    throw new BackupProblem(
      "wrongKey",
      "This is not the ENCRYPTION_KEY of the backed up server",
    );
  }
  return key;
}

/** Betas count too: 27.1.0-beta.2 is newer than 27.1.0-beta.1. */
export function isNewer(version: string, than: string): boolean {
  if (isOlderVersion(than, version)) return true;
  if (isOlderVersion(version, than)) return false;
  const beta = (text: string) =>
    text.includes("-") ? Number(/(\d+)$/.exec(text)?.[1] ?? 0) : Infinity;
  return beta(version) > beta(than);
}

function chooseMode(
  start: BackupStart,
  options: RestoreOptions,
  flavor: string,
): TableMode {
  if (start.desktop !== options.desktop) {
    throw new BackupProblem(
      "otherDatabase",
      start.desktop
        ? "This backup is from the desktop app and only restores there"
        : "This backup is from a server and only restores on a server",
    );
  }
  if (isNewer(start.version, options.version)) {
    throw new BackupProblem(
      "newerVersion",
      `This backup is from Termix ${start.version}, which is newer than this server`,
    );
  }
  if (start.dialect === options.dialect && start.flavor === flavor) {
    return "asBackedUp";
  }
  if (start.version !== options.version) {
    throw new BackupProblem(
      "otherDatabase",
      `This backup is from another type of database, so it needs Termix ${start.version}`,
    );
  }
  return "asThisVersion";
}

/** Writes one file of the backup under `root`, where nothing is yet. */
export async function stageFile(
  root: string,
  entry: Extract<BackupEntry, { type: "file" }>,
): Promise<void> {
  const target = path.join(root, ...entry.path.split("/"));
  await fs.promises.mkdir(path.dirname(target), {
    recursive: true,
    mode: 0o700,
  });
  const handle = await fs.promises.open(
    target,
    "wx",
    0o600 | (entry.mode & 0o100),
  );
  try {
    for await (const chunk of entry.body) await handle.writeFile(chunk);
    const time = new Date(entry.mtimeMs);
    if (entry.mtimeMs > 0) await handle.utimes(time, time);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

interface Target {
  writer(mode: TableMode, stagedPlugins: string): Promise<DatabaseWriter>;
  /** After the last row. `ready` is noted before a remote database commits. */
  finish(writer: DatabaseWriter, ready: () => void): Promise<LeftOut[]>;
  /** Clears what a failed restore left. */
  abort(): Promise<void>;
  close(): void;
}

async function sqliteTarget(fresh: string): Promise<Target> {
  const encrypted = process.env.DB_FILE_ENCRYPTION !== "false";
  const file = path.join(fresh, encrypted ? "db.sqlite.pages" : "db.sqlite");
  const db = new Database(file);
  if (encrypted) db.key(await SystemCrypto.getInstance().getDatabaseKey());
  // Nothing else reads this file yet, and a cut off restore starts over.
  db.pragma("journal_mode = MEMORY");
  db.pragma("synchronous = OFF");
  return {
    async writer(mode, stagedPlugins) {
      if (mode === "asBackedUp") return openSqliteWriter(db, mode);
      db.pragma("foreign_keys = OFF");
      const steps = await makeSqliteTables(db, stagedPlugins);
      return openSqliteWriter(db, mode, steps);
    },
    async finish(writer, ready) {
      const leftOut = await writer.finish();
      if (db.pragma("quick_check", { simple: true }) !== "ok") {
        throw new BackupProblem("failed", "The restored database is not whole");
      }
      db.close();
      setModeIfSupported(file, 0o600);
      syncFile(file);
      ready();
      return leftOut;
    },
    abort: async () => {},
    close: () => void db.close(),
  };
}

function remoteTarget(
  session: RemoteSession,
  db: unknown,
  dataDir: string,
  onCleared: () => void,
): Target {
  // Only Postgres can take back that tables were dropped.
  let cleared = false;
  return {
    async writer(mode, stagedPlugins) {
      cleared = session.dialect === "mysql" || mode === "asThisVersion";
      if (mode === "asBackedUp") return openRemoteWriter(session, mode);
      await dropTermixTables(session);
      const steps = await makeRemoteTables(
        session,
        db as PortableDatabase,
        stagedPlugins,
      );
      return openRemoteWriter(session, mode, steps);
    },
    async finish(writer, ready) {
      // First the note, then the commit. The other way around, a crash in
      // between would leave rows that no key here opens.
      ready();
      try {
        return await writer.finish();
      } catch (error) {
        cancelRestore(dataDir);
        throw error;
      }
    },
    async abort() {
      if (!cleared) return;
      await dropTermixTables(session).catch(() => {});
      onCleared();
    },
    close: () => session.close(),
  };
}

async function assertFree(options: RestoreOptions): Promise<void> {
  if (options.replace) return;
  if (await options.inUse()) {
    throw new BackupProblem("notEmpty", "This server already has accounts");
  }
}

/**
 * Returns once the restored data waits for a restart. The caller restarts the
 * server right after, or says to. Throws a BackupProblem with nothing changed.
 */
export async function restoreBackup(
  options: RestoreOptions,
): Promise<RestoreResult> {
  const { dataDir, file, signal, dialect } = options;
  const remote = dialect !== "sqlite";
  if (remote && options.replace) {
    throw new BackupProblem(
      "notEmpty",
      "Only an empty Postgres or MySQL database can take a backup",
    );
  }
  if (restoreWaits(dataDir)) {
    throw new BackupProblem("busy", "A restore already waits for a restart");
  }
  await assertFree(options);

  const root = path.join(dataDir, RESTORE_DIR);
  const fresh = path.join(root, "new");
  await fs.promises.mkdir(root, { recursive: true, mode: 0o700 });
  await fs.promises.rm(fresh, { recursive: true, force: true });

  const size = Math.max(1, (await fs.promises.stat(file)).size);
  const progress = (step: "checking" | "restoring") => {
    let read = 0;
    return (bytes: number) => {
      read += bytes;
      options.onProgress?.(step, Math.min(99, Math.floor((read / size) * 100)));
    };
  };

  const key = await backupKey(file, options.passphrase);
  const free = freeBytes(root) - SPARE_BYTES;
  const connect = () => openRemoteSession(dialect as RemoteDialect, options.db);
  let flavor = "sqlite";
  if (remote) {
    const asking = await connect();
    try {
      flavor = await remoteFlavor(asking);
    } finally {
      asking.close();
    }
  }
  let mode: TableMode = "asBackedUp";
  const checked = await checkBackup(file, key, {
    accept: (start) => {
      mode = chooseMode(start, options, flavor);
    },
    maxBytes: free,
    signal,
    onRead: progress("checking"),
  });
  // A database is bigger than its rows: indexes and page headers.
  const needed = checked.fileBytes + (remote ? 0 : checked.rowBytes * 2);
  if (needed > free) {
    throw new BackupProblem(
      "noSpace",
      "There is not enough free space for this backup",
    );
  }
  if (checked.users === 0) {
    throw new BackupProblem("damaged", "The backup holds no accounts");
  }

  const chosenKey = await chooseKey(checked, options.encryptionKey);

  const session = remote ? await connect() : null;
  let target: Target | null = null;
  let writer: DatabaseWriter | null = null;
  let finished = false;
  try {
    await fs.promises.mkdir(fresh, { mode: 0o700 });
    target = session
      ? remoteTarget(session, options.db, dataDir, () => options.onCleared?.())
      : await sqliteTarget(fresh);
    const plugins = path.join(fresh, "plugins");
    await assertFree(options);

    const opened = await walkBackup(
      file,
      key,
      async (entry) => {
        if (entry.type === "settings") {
          const settings = path.join(fresh, ".env");
          await fs.promises.writeFile(
            settings,
            mergeSettingsFile(entry.text, dataDir, chosenKey),
            { mode: 0o600 },
          );
          syncFile(settings);
        } else if (entry.type === "file") {
          await stageFile(fresh, entry);
        } else {
          writer ??= await target!.writer(mode, plugins);
          await writer.write(entry.table, entry.rows);
        }
      },
      { signal, onRead: progress("restoring") },
    );
    if (!writer) throw new BackupProblem("damaged", "The backup has no tables");
    if (fs.existsSync(plugins)) await makeTreeReadable(plugins);

    // A remote database is locked or emptied by now, so only a file asks.
    if (!remote) await assertFree(options);
    const leftOut = await target.finish(writer, () =>
      markReady(dataDir, {
        remote,
        keepOld: options.replace === true,
        replaces: fs
          .readdirSync(dataDir)
          .filter((name) => !isLeftOut(name) && name !== RESTORE_DIR),
        note: {
          createdAt: opened.start.createdAt,
          version: opened.start.version,
          file: path.basename(file),
          users: checked.users,
          hosts: checked.hosts,
          by: options.by,
          ...(options.ipAddress && { ipAddress: options.ipAddress }),
        },
      }),
    );
    finished = true;
    return {
      start: opened.start,
      users: checked.users,
      hosts: checked.hosts,
      files: checked.files,
      leftOut,
    };
  } catch (error) {
    await (writer as DatabaseWriter | null)?.abort().catch(() => {});
    await target?.abort();
    throw error;
  } finally {
    try {
      target?.close();
      session?.close();
    } catch {
      // Closed already.
    }
    if (!finished) {
      await fs.promises
        .rm(fresh, { recursive: true, force: true })
        .catch(() => {});
    }
  }
}
