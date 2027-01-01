/**
 * Reads the whole database as it was at one moment, while people keep
 * working: a copy of the file on SQLite, a read only snapshot transaction on
 * Postgres and MySQL.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import Database from "better-sqlite3";
import type { DatabaseDialect } from "../database/db/dialect.js";
import { onDisk } from "../utils/on-disk.js";
import { setModeIfSupported } from "../utils/sync-to-disk.js";
import {
  openRemoteSession,
  remoteFlavor,
  type RemoteDialect,
  type RemoteSession,
} from "./remote-session.js";
import { columnKind, type RowValue } from "./rows.js";
import {
  isTermixTable,
  MIGRATION_LIST,
  quoteName,
  type BackupTable,
  type DatabaseReader,
} from "./tables.js";

const require = createRequire(import.meta.url);

// CommonJS in a string, so no build has to find it.
const COPY_WORKER = `"use strict";
const { workerData } = require("node:worker_threads");
const Database = require(workerData.module);
const db = new Database(workerData.file, { fileMustExist: true, timeout: 30000 });
if (workerData.key) db.key(Buffer.from(workerData.key));
db.pragma("temp_store = MEMORY");
db.prepare("VACUUM INTO ?").run(workerData.target);
db.close();
`;

function copyInWorker(
  file: string,
  target: string,
  key: Buffer | null,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(COPY_WORKER, {
      eval: true,
      workerData: {
        module: onDisk(require.resolve("better-sqlite3")),
        file,
        target,
        key: key ? new Uint8Array(key) : null,
      },
    });
    worker.once("error", reject);
    worker.once("exit", (code) =>
      code === 0 ? resolve() : reject(new Error("The database copy failed")),
    );
  });
}

/**
 * Copies the live SQLite database to a file with the same key. Off the main
 * thread when readers and writers do not block each other (WAL).
 */
async function copySqlite(
  live: Database.Database,
  target: string,
  key: Buffer | null,
): Promise<void> {
  const wal = live.pragma("journal_mode", { simple: true }) === "wal";
  if (wal && !live.memory) {
    try {
      await copyInWorker(live.name, target, key);
      return;
    } catch {
      fs.rmSync(target, { force: true });
    }
  }
  live.prepare("VACUUM INTO ?").run(target);
}

export function describeSqliteTables(db: Database.Database): BackupTable[] {
  const objects = db
    .prepare(
      "SELECT type, name, tbl_name AS owner, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND sql IS NOT NULL ORDER BY rowid",
    )
    .all() as Array<{ type: string; name: string; owner: string; sql: string }>;
  const numbered = objects.some(({ sql }) => /autoincrement/i.test(sql))
    ? new Map(
        (
          db.prepare("SELECT name, seq FROM sqlite_sequence").all() as Array<{
            name: string;
            seq: number;
          }>
        ).map(({ name, seq }) => [name, Number(seq) + 1]),
      )
    : new Map<string, number>();
  return objects
    .filter(({ type }) => type === "table")
    .map(({ name, sql }) => {
      const columns = db
        .prepare(`SELECT name, type, pk FROM pragma_table_info(?)`)
        .all(name) as Array<{ name: string; type: string; pk: number }>;
      const next = numbered.get(name);
      const key = columns.find((column) => column.pk === 1);
      return {
        name,
        columns: columns.map((column) => ({
          name: column.name,
          type: column.type,
          kind: columnKind(column.type),
        })),
        create: sql,
        after: objects
          .filter(({ type, owner }) => type === "index" && owner === name)
          .map((index) => index.sql),
        auto: next && key ? { column: key.name, next } : null,
      };
    });
}

/** Lets other work run between batches: reading SQLite holds the thread. */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));
const BATCH_ROWS = 100;

/** Reads a file nothing writes to while this runs. */
export function readSqliteFile(
  opened: Database.Database,
  close: () => void,
): DatabaseReader {
  return {
    dialect: "sqlite",
    flavor: "sqlite",
    tables: describeSqliteTables(opened),
    async *rows(table) {
      const names = table.columns.map(({ name }) => quoteName("sqlite", name));
      const statement = opened
        .prepare(
          `SELECT ${names.join(", ")} FROM ${quoteName("sqlite", table.name)}`,
        )
        .raw(true)
        .safeIntegers(true);
      let count = 0;
      for (const row of statement.iterate() as Iterable<RowValue[]>) {
        yield row;
        if (++count % BATCH_ROWS === 0) await breathe();
      }
    },
    close: async () => close(),
  };
}

export async function openSqliteReader(options: {
  live: Database.Database;
  key: Buffer | null;
  tempDir: string;
}): Promise<DatabaseReader> {
  fs.mkdirSync(options.tempDir, { recursive: true, mode: 0o700 });
  const copy = path.join(
    options.tempDir,
    `copy-${crypto.randomBytes(6).toString("hex")}.db`,
  );
  let db: Database.Database | null = null;
  try {
    await copySqlite(options.live, copy, options.key);
    setModeIfSupported(copy, 0o600);
    db = new Database(copy, { readonly: true, fileMustExist: true });
    if (options.key) db.key(options.key);
    const opened = db;
    return readSqliteFile(opened, () => {
      opened.close();
      fs.rmSync(copy, { force: true });
    });
  } catch (error) {
    db?.close();
    fs.rmSync(copy, { force: true });
    throw error;
  }
}

/** The foreign keys of a Postgres table, as statements. */
export async function postgresForeignKeys(
  session: RemoteSession,
): Promise<Array<{ table: string; name: string; add: string }>> {
  const rows = await session.query<{ t: string; name: string; def: string }>(
    `SELECT c.relname AS t, k.conname AS name, pg_get_constraintdef(k.oid) AS def
     FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
     WHERE c.relnamespace = current_schema()::regnamespace AND k.contype = 'f'
     ORDER BY c.relname, k.conname`,
  );
  return rows
    .filter(({ t }) => isTermixTable(t))
    .map(({ t, name, def }) => ({
      table: t,
      name,
      add: `ALTER TABLE ${quoteName("postgres", t)} ADD CONSTRAINT ${quoteName("postgres", name)} ${def}`,
    }));
}

async function describePostgresTables(
  session: RemoteSession,
): Promise<BackupTable[]> {
  const [{ s: schemaName }] = await session.query<{ s: string }>(
    "SELECT current_schema() AS s",
  );
  const columns = (
    await session.query<{
      t: string;
      name: string;
      type: string;
      required: boolean;
      fallback: string | null;
      identity: string;
      seq: string | null;
    }>(
      `SELECT c.relname AS t, a.attname AS name,
              format_type(a.atttypid, a.atttypmod) AS type,
              a.attnotnull AS required, pg_get_expr(d.adbin, d.adrelid) AS fallback,
              a.attidentity::text AS identity,
              pg_get_serial_sequence(quote_ident(c.relname), a.attname) AS seq
       FROM pg_class c
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
       LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
       WHERE c.relnamespace = current_schema()::regnamespace AND c.relkind = 'r'
       ORDER BY c.relname, a.attnum`,
    )
  ).filter(({ t }) => isTermixTable(t));
  const constraints = await session.query<{
    t: string;
    name: string;
    def: string;
  }>(
    `SELECT c.relname AS t, k.conname AS name, pg_get_constraintdef(k.oid) AS def
     FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
     WHERE c.relnamespace = current_schema()::regnamespace AND k.contype IN ('p', 'u', 'c')
     ORDER BY k.contype, k.conname`,
  );
  const indexes = await session.query<{ t: string; def: string }>(
    `SELECT c.relname AS t, pg_get_indexdef(i.indexrelid) AS def
     FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid
     WHERE c.relnamespace = current_schema()::regnamespace
       AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid AND k.contype IN ('p', 'u', 'x'))
     ORDER BY i.indexrelid`,
  );
  const foreignKeys = await postgresForeignKeys(session);

  const tables: BackupTable[] = [];
  for (const name of new Set(columns.map(({ t }) => t))) {
    const own = columns.filter(({ t }) => t === name);
    let auto: BackupTable["auto"] = null;
    const lines: string[] = [];
    for (const column of own) {
      let line = quoteName("postgres", column.name);
      const numbered =
        column.identity !== "" || /^nextval\(/i.test(column.fallback ?? "");
      if (numbered) {
        line += column.type === "bigint" ? " bigserial" : " serial";
        if (column.seq) {
          const [{ next }] = await session.query<{ next: string }>(
            `SELECT (CASE WHEN is_called THEN last_value + 1 ELSE last_value END)::text AS next FROM ${column.seq}`,
          );
          auto = { column: column.name, next: Number(next) };
        }
      } else {
        line += ` ${column.type}`;
        if (column.fallback !== null) line += ` DEFAULT ${column.fallback}`;
      }
      if (column.required) line += " NOT NULL";
      lines.push(line);
    }
    for (const { t, name: id, def } of constraints) {
      if (t === name) {
        lines.push(`CONSTRAINT ${quoteName("postgres", id)} ${def}`);
      }
    }
    tables.push({
      name,
      columns: own.map((column) => ({
        name: column.name,
        type: column.type,
        kind: columnKind(column.type),
      })),
      create: `CREATE TABLE ${quoteName("postgres", name)} (${lines.join(", ")})`,
      after: [
        ...indexes
          .filter(({ t }) => t === name)
          .map(({ def }) =>
            // Written without the schema, since the new server may use another.
            def
              .replace(` ON ${schemaName}.`, " ON ")
              .replace(` ON "${schemaName}".`, " ON "),
          ),
        ...foreignKeys
          .filter(({ table }) => table === name)
          .map(({ add }) => add),
      ],
      auto,
    });
  }

  // Drizzle keeps its list in a schema of its own.
  const [list] = await session.query<{ found: string | null }>(
    `SELECT to_regclass('drizzle.${MIGRATION_LIST}')::text AS found`,
  );
  if (list?.found) {
    tables.push({
      name: MIGRATION_LIST,
      columns: [
        { name: "hash", type: "text", kind: "text" },
        { name: "created_at", type: "bigint", kind: "integer" },
      ],
      create: `CREATE TABLE "${MIGRATION_LIST}" ("hash" text NOT NULL, "created_at" bigint)`,
      after: [],
      auto: null,
    });
  }
  return tables;
}

async function describeMysqlTables(
  session: RemoteSession,
): Promise<BackupTable[]> {
  const rows = (
    await session.query<{ t: string; c: string; type: string; extra: string }>(
      `SELECT c.TABLE_NAME AS t, c.COLUMN_NAME AS c, c.COLUMN_TYPE AS type, c.EXTRA AS extra
       FROM information_schema.COLUMNS c
       JOIN information_schema.TABLES b ON b.TABLE_SCHEMA = c.TABLE_SCHEMA AND b.TABLE_NAME = c.TABLE_NAME
       WHERE c.TABLE_SCHEMA = DATABASE() AND b.TABLE_TYPE = 'BASE TABLE'
       ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION`,
    )
  ).filter(({ t }) => isTermixTable(t));
  const tables: BackupTable[] = [];
  for (const name of new Set(rows.map(({ t }) => t))) {
    const own = rows.filter(({ t }) => t === name);
    const [made] = await session.query<{ "create table": string }>(
      `SHOW CREATE TABLE ${quoteName("mysql", name)}`,
    );
    const create = made["create table"];
    const next = /\bAUTO_INCREMENT=(\d+)/.exec(create);
    const numbered = own.find(({ extra }) => /auto_increment/i.test(extra));
    tables.push({
      name,
      columns: own.map(({ c, type }) => ({
        name: c,
        type: String(type),
        kind: columnKind(String(type)),
      })),
      create,
      after: [],
      auto:
        numbered && next ? { column: numbered.c, next: Number(next[1]) } : null,
    });
  }
  return tables;
}

export async function openRemoteReader(
  dialect: RemoteDialect,
  db: unknown,
): Promise<DatabaseReader> {
  const session = await openRemoteSession(dialect, db);
  try {
    const flavor = await remoteFlavor(session);
    if (dialect === "postgres") {
      await session.query(
        "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      await session.query("SET LOCAL TimeZone = 'UTC'");
      // Postgres 11 and older round a number to 15 digits otherwise.
      await session.query("SET LOCAL extra_float_digits = 3");
    } else {
      await session.query("SET SESSION time_zone = '+00:00'");
      await session.query(
        "SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ",
      );
      await session.query(
        "START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY",
      );
    }
    const tables =
      dialect === "postgres"
        ? await describePostgresTables(session)
        : await describeMysqlTables(session);
    return {
      dialect,
      flavor,
      tables,
      rows: (table) => {
        const from =
          dialect === "postgres" && table.name === MIGRATION_LIST
            ? `drizzle."${MIGRATION_LIST}" ORDER BY id`
            : quoteName(dialect, table.name);
        return session.stream(
          `SELECT ${table.columns.map(({ name }) => quoteName(dialect, name)).join(", ")} FROM ${from}`,
          table.columns,
        );
      },
      close: async () => session.close(),
    };
  } catch (error) {
    session.close();
    throw error;
  }
}

/** Opens the database this server runs on. */
export async function openLiveReader(tempDir: string): Promise<DatabaseReader> {
  const { resolveDatabaseDialect } = await import("../database/db/dialect.js");
  const { getDb, getSqlite } = await import("../database/db/connection.js");
  const dialect: DatabaseDialect = resolveDatabaseDialect();
  if (dialect !== "sqlite") return openRemoteReader(dialect, getDb());
  const encrypted = process.env.DB_FILE_ENCRYPTION !== "false";
  const { SystemCrypto } = await import("../crypto/system-crypto.js");
  return openSqliteReader({
    live: getSqlite(),
    key: encrypted ? await SystemCrypto.getInstance().getDatabaseKey() : null,
    tempDir,
  });
}
