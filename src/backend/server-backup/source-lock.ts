/**
 * Opens the database a server used until now for a move to another one. While
 * it is open nobody else can write to it, and nothing here writes to it either.
 */

import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { SystemCrypto } from "../crypto/system-crypto.js";
import { BackupProblem } from "./problem.js";
import { openRemoteReader, readSqliteFile } from "./read-database.js";
import {
  openRemoteSession,
  type RemoteDialect,
  type RemoteSession,
} from "./remote-session.js";
import { MIGRATION_LIST, quoteName, type DatabaseReader } from "./tables.js";

const inUse = (cause: unknown) =>
  new BackupProblem(
    "busy",
    "Something still writes to the database. Stop every Termix server that uses it first",
    { cause },
  );

export const isEncryptedFile = () => process.env.DB_FILE_ENCRYPTION !== "false";
export const sqliteFile = (dataDir: string) =>
  path.join(dataDir, isEncryptedFile() ? "db.sqlite.pages" : "db.sqlite");

export async function lockSqlite(dataDir: string): Promise<DatabaseReader> {
  const file = sqliteFile(dataDir);
  if (!fs.existsSync(file)) {
    throw new BackupProblem(
      "failed",
      `There is no database at ${file}. Start this version of Termix once first`,
    );
  }
  const key = isEncryptedFile()
    ? await SystemCrypto.getInstance().getDatabaseKey()
    : null;
  const extras = ["-wal", "-shm"].map((suffix) => file + suffix);
  const fresh = extras.filter((name) => !fs.existsSync(name));
  const open = (readonly: boolean) => {
    const db = new Database(file, {
      fileMustExist: true,
      readonly,
      timeout: 3000,
    });
    if (key) db.key(key);
    return db;
  };

  let lock: Database.Database | null = null;
  let reader: Database.Database | null = null;
  const close = () => {
    // The reader goes last. It cannot write, so the last one to leave does
    // not fold the WAL into the file, which would change it.
    if (lock?.inTransaction) lock.exec("ROLLBACK");
    lock?.close();
    reader?.close();
    lock = reader = null;
    for (const name of fresh) {
      const made = fs.existsSync(name) && fs.statSync(name);
      if (made && (name.endsWith("-shm") || made.size === 0)) {
        fs.rmSync(name, { force: true });
      }
    }
  };
  try {
    lock = open(false);
    try {
      lock.exec("BEGIN IMMEDIATE");
    } catch (error) {
      if (/^SQLITE_(BUSY|LOCKED)/.test((error as { code?: string }).code ?? ""))
        throw inUse(error);
      throw error;
    }
    reader = open(true);
    reader.exec("BEGIN");
    return readSqliteFile(reader, close);
  } catch (error) {
    close();
    throw error;
  }
}

async function lockTables(
  session: RemoteSession,
  names: string[],
): Promise<void> {
  const quoted = names.map((name) => quoteName(session.dialect, name));
  try {
    if (session.dialect === "postgres") {
      await session.query("BEGIN");
      await session.query(
        `LOCK TABLE ${quoted.join(", ")} IN SHARE MODE NOWAIT`,
      );
    } else {
      await session.query("SET SESSION lock_wait_timeout = 5");
      await session.query(
        `LOCK TABLES ${quoted.map((name) => `${name} READ`).join(", ")}`,
      );
    }
  } catch (error) {
    const { code } = error as { code?: string };
    if (code === "55P03" || code === "ER_LOCK_WAIT_TIMEOUT") throw inUse(error);
    throw error;
  }
}

export async function lockRemote(
  dialect: RemoteDialect,
  db: unknown,
): Promise<DatabaseReader> {
  // Only to know which tables there are.
  const first = await openRemoteReader(dialect, db);
  await first.close();
  const names = first.tables
    .map(({ name }) => name)
    .filter((name) => name !== MIGRATION_LIST || dialect === "mysql");
  if (!names.includes("users")) {
    throw new BackupProblem(
      "failed",
      "The database Termix is set to use has no Termix tables",
    );
  }
  const lock = await openRemoteSession(dialect, db);
  try {
    await lockTables(lock, names);
    const reader = await openRemoteReader(dialect, db);
    return {
      ...reader,
      close: async () => {
        await reader.close();
        lock.close();
      },
    };
  } catch (error) {
    lock.close();
    throw error;
  }
}
