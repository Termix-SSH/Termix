/**
 * Servers to back up and restore. SQLite always runs. With TEST_DIALECT and
 * TEST_DATABASE_URL set (see database/repositories/test-support.ts) the same
 * tests also go through a real Postgres or MySQL.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { vi } from "vitest";
import { SystemCrypto } from "../../crypto/system-crypto.js";
import { connectRemoteDatabase } from "../../database/db/connect.js";
import type { DatabaseDialect } from "../../database/db/dialect.js";
import type { PortableDatabase } from "../../database/repositories/database-context.js";
import {
  writeBackupFile,
  type BackupOptions,
} from "../../server-backup/make-backup.js";
import {
  openRemoteReader,
  openSqliteReader,
} from "../../server-backup/read-database.js";
import {
  openRemoteSession,
  type RemoteDialect,
  type RemoteSession,
} from "../../server-backup/remote-session.js";
import type { RowValue } from "../../server-backup/rows.js";
import {
  makeRemoteTables,
  makeSqliteTables,
} from "../../server-backup/schema-now.js";
import {
  quoteName,
  type BackupTable,
  type DatabaseReader,
} from "../../server-backup/tables.js";
import { dropTermixTables } from "../../server-backup/write-database.js";

export const PASSPHRASE = "correct horse battery";
export const VERSION = "27.1.0";
export const remoteDialect = process.env.TEST_DIALECT as
  RemoteDialect | undefined;

let pool: PortableDatabase | null = null;
export async function remoteDb(): Promise<PortableDatabase> {
  pool ??= await connectRemoteDatabase(remoteDialect as DatabaseDialect, {
    DATABASE_URL: process.env.TEST_DATABASE_URL,
  });
  return pool;
}

export async function withSession<T>(
  work: (session: RemoteSession) => Promise<T>,
): Promise<T> {
  const session = await openRemoteSession(remoteDialect!, await remoteDb());
  try {
    return await work(session);
  } finally {
    session.close();
  }
}

export async function closeRemote(): Promise<void> {
  if (!pool) return;
  await withSession(dropTermixTables);
  await (
    pool as unknown as { $client: { end(): Promise<void> } }
  ).$client.end();
  pool = null;
}

export interface TestServer {
  dir: string;
  databaseKey: Buffer;
  encryptionKey: Buffer;
}

export function makeServer(encryptionKey = crypto.randomBytes(32)): TestServer {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-backup-"));
  return { dir, databaseKey: crypto.randomBytes(32), encryptionKey };
}

/** Makes the code under test run as this server. */
export function runAs(server: TestServer): void {
  vi.stubEnv("DATA_DIR", server.dir);
  const env = `ENCRYPTION_KEY=${server.encryptionKey.toString("hex")}`;
  const file = path.join(server.dir, ".env");
  if (!fs.existsSync(file)) {
    fs.writeFileSync(
      file,
      `${env}\nDATABASE_KEY=${server.databaseKey.toString("hex")}\nJWT_SECRET=own-${path.basename(server.dir)}\n`,
    );
  }
  const system = SystemCrypto.getInstance();
  vi.spyOn(system, "getDatabaseKey").mockResolvedValue(server.databaseKey);
  vi.spyOn(system, "getEncryptionKey").mockResolvedValue(server.encryptionKey);
}

const quoteOf = (dialect: DatabaseDialect) => (name: string) =>
  quoteName(dialect, name);

// These take only certain words on MySQL.
const ENUMS: Record<string, string> = {
  scope: "admin",
  level: "admin",
  last_status: "ok",
  on_gone: "keep",
  placement: "folder",
};

/**
 * One row in every table, where every number is 1 and every text "1", so each
 * foreign key finds its row. Skips the lists of migrations that ran.
 */
function filler(table: BackupTable): RowValue[] {
  return table.columns.map(({ name, kind }) => {
    if (ENUMS[name]) return ENUMS[name];
    if (kind === "integer") return 1;
    if (kind === "real") return 1.5;
    if (kind === "boolean") return true;
    return kind === "bytes" ? Buffer.from([0, 1, 254, 255]) : "1";
  });
}
const isFilled = ({ name }: BackupTable) =>
  name !== "plugin_migrations" && name !== "__drizzle_migrations";

export const STRANGE = 'Zoë "Ünï" \\ 🚀\n\ttab \' quote';

export async function fillSqlite(server: TestServer): Promise<void> {
  const db = openSqlite(server);
  await makeSqliteTables(db, null);
  db.pragma("foreign_keys = OFF");
  const reader = await openSqliteReader({
    live: db,
    key: server.databaseKey,
    tempDir: path.join(server.dir, ".restore", "work"),
  });
  await reader.close();
  for (const table of reader.tables.filter(isFilled)) {
    db.prepare(`DELETE FROM "${table.name}"`).run();
    db.prepare(
      `INSERT INTO "${table.name}" (${table.columns.map(({ name }) => `"${name}"`).join(", ")}) VALUES (${table.columns.map(() => "?").join(", ")})`,
    ).run(
      filler(table).map((value) =>
        typeof value === "boolean" ? Number(value) : value,
      ),
    );
  }
  db.prepare("UPDATE settings SET value = ? WHERE key = '1'").run(STRANGE);
  db.close();
}

export function openSqlite(server: TestServer): Database.Database {
  const db = new Database(path.join(server.dir, "db.sqlite.pages"));
  db.key(server.databaseKey);
  return db;
}

export async function fillRemote(): Promise<void> {
  const db = await remoteDb();
  await withSession(async (session) => {
    await dropTermixTables(session);
    await makeRemoteTables(session, db, null);
    const reader = await openRemoteReader(remoteDialect!, db);
    await reader.close();
    const quote = quoteOf(remoteDialect!);
    // Off for this session only. The rows do fit together in the end.
    await session.query(
      remoteDialect === "postgres"
        ? "SET session_replication_role = replica"
        : "SET SESSION FOREIGN_KEY_CHECKS = 0",
    );
    for (const table of reader.tables.filter(isFilled)) {
      await session.query(`DELETE FROM ${quote(table.name)}`);
      await session.query(
        `INSERT INTO ${quote(table.name)} (${table.columns.map(({ name }) => quote(name)).join(", ")}) VALUES (${table.columns.map((_, i) => (remoteDialect === "postgres" ? `$${i + 1}` : "?")).join(", ")})`,
        filler(table),
      );
    }
    await session.query(
      `UPDATE settings SET value = ${remoteDialect === "postgres" ? "$1" : "?"} WHERE ${quote("key")} = '1'`,
      [STRANGE],
    );
  });
}

export type Content = Record<string, Array<Record<string, unknown>>>;

/** Every table with its rows, in a shape that is the same on all databases. */
async function contentOf(reader: DatabaseReader): Promise<Content> {
  const content: Content = {};
  try {
    for (const table of reader.tables) {
      const rows: Array<Record<string, unknown>> = [];
      for await (const row of reader.rows(table)) {
        rows.push(
          Object.fromEntries(
            row.map((value, i) => [
              table.columns[i].name,
              Buffer.isBuffer(value)
                ? value.toString("hex")
                : typeof value === "bigint" || typeof value === "boolean"
                  ? Number(value)
                  : value,
            ]),
          ),
        );
      }
      content[table.name] = rows;
    }
  } finally {
    await reader.close();
  }
  return content;
}

export async function readSqlite(server: TestServer): Promise<Content> {
  const live = openSqlite(server);
  try {
    return await contentOf(
      await openSqliteReader({
        live,
        key: server.databaseKey,
        tempDir: path.join(server.dir, "read"),
      }),
    );
  } finally {
    live.close();
    fs.rmSync(path.join(server.dir, "read"), { recursive: true });
  }
}

export const readRemote = async () =>
  contentOf(await openRemoteReader(remoteDialect!, await remoteDb()));

export function writeFiles(server: TestServer): void {
  const put = (file: string, body: string | Buffer, mode = 0o600) => {
    const full = path.join(server.dir, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body, { mode });
  };
  put("ssl/termix.crt", "certificate");
  put("ssl/termix.key", "private key");
  put("plugins/hello/plugin.json", "{}");
  put("plugin-data/hello/bin/run", "#!/bin/sh", 0o700);
  put("plugin-data/hello/big.bin", crypto.randomBytes(300_000));
  put("plugin-data/hello/empty", "");
  put("plugin-data/hello/Zoë 🚀.txt", "name");
  put("plugin-data/session-recording/session_logs/1/a.cast", "recorded");
  put("plugin-data/session-recording/session_recordings/1/b.guac", "desktop");
  put("uploads/half.zip", "leftover");
  put("backups/server/older.tmxbackup", "older");
  put(".plugin-data-owners.json", '{"hello":20001}');
}

export async function backUp(
  server: TestServer,
  options: Partial<BackupOptions> = {},
): Promise<string> {
  runAs(server);
  const file = path.join(server.dir, "backups", "server", "test.tmxbackup");
  fs.rmSync(file, { force: true });
  await writeBackupFile(
    {
      dataDir: server.dir,
      passphrase: PASSPHRASE,
      recordings: true,
      outsideKeys: false,
      version: VERSION,
      desktop: false,
      openReader: async (tempDir) => {
        const live = openSqlite(server);
        try {
          const reader = await openSqliteReader({
            live,
            key: server.databaseKey,
            tempDir,
          });
          return reader;
        } finally {
          live.close();
        }
      },
      ...options,
    },
    file,
  );
  return file;
}
