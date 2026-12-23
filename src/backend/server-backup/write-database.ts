/**
 * Puts the tables of a backup into a database.
 *
 * Into the same type of database they come back exactly as they were, made
 * with their own statements, and the next start upgrades them like any other
 * older database. Into another type the tables are made the way this version
 * makes them, and the rows are fitted in. That only works for a backup of this
 * same version, since an upgrade step cannot be translated.
 */

import type Database from "better-sqlite3";
import type { DatabaseDialect } from "../database/db/dialect.js";
import { assertSafeDdl } from "./ddl-check.js";
import { damaged } from "./problem.js";
import { describeSqliteTables, postgresForeignKeys } from "./read-database.js";
import type { RemoteSession } from "./remote-session.js";
import type { FeatureSteps } from "./schema-now.js";
import {
  columnKind,
  convertValue,
  type ColumnKind,
  type RowValue,
} from "./rows.js";
import {
  EMPTY_AFTER_RESTORE,
  isTermixTable,
  MIGRATION_LIST,
  quoteName,
  type BackupTable,
} from "./tables.js";

export type TableMode = "asBackedUp" | "asThisVersion";

/** Rows or columns with something in them that the new database has no place for. */
export interface LeftOut {
  table: string;
  column?: string;
  rows: number;
}

export interface DatabaseWriter {
  /** Takes one table. Its rows have to be read to the end. */
  write(table: BackupTable, rows: AsyncIterable<RowValue[]>): Promise<number>;
  /** Indexes, foreign keys and numbering. Nothing counts before this. */
  finish(): Promise<LeftOut[]>;
  /** Leaves the database empty of Termix tables, or as it was. */
  abort(): Promise<void>;
}

// These name the steps that ran on the old database, not on this one.
export const NOT_TRANSLATED = new Set([MIGRATION_LIST, "plugin_migrations"]);
// So the next start does not make the tables of a feature again.
const NOTE_STEP =
  "INSERT INTO plugin_migrations (plugin_id, migration_id, checksum) SELECT id, $1, $2 FROM plugins WHERE id = $3";
const BATCH_ROWS = 200;
const BATCH_BYTES = 1024 * 1024;

interface Column {
  name: string;
  kind: ColumnKind;
  /** Takes no NULL. */
  required?: boolean;
  /** Is filled in by the database when it is left out. */
  fallback?: boolean;
}

function blank(kind: ColumnKind): RowValue {
  if (kind === "text") return "";
  if (kind === "bytes") return Buffer.alloc(0);
  return kind === "boolean" ? false : 0;
}

/** Chooses which values of a row go where, and counts what has no place. */
class Fitting {
  readonly target: Column[];
  private readonly from: number[];
  private readonly dropped: Array<{ name: string; at: number }>;
  private readonly lost = new Map<string, number>();

  constructor(
    private readonly table: BackupTable,
    existing: Column[] | null,
    private readonly dialect: DatabaseDialect,
  ) {
    const at = new Map(table.columns.map((column, i) => [column.name, i]));
    // A database that came a long way can have a retired column that still
    // wants a value.
    this.target = existing
      ? existing.filter(
          ({ name, required, fallback }) =>
            at.has(name) || (required && !fallback),
        )
      : table.columns;
    this.from = this.target.map(({ name }) => at.get(name) ?? -1);
    const kept = new Set(this.target.map(({ name }) => name));
    this.dropped = table.columns
      .map(({ name }, i) => ({ name, at: i }))
      .filter(({ name }) => !kept.has(name));
    this.convert = existing !== null;
  }

  private readonly convert: boolean;

  row(row: RowValue[]): RowValue[] {
    for (const { name, at } of this.dropped) {
      if (row[at] !== null) this.lost.set(name, (this.lost.get(name) ?? 0) + 1);
    }
    return this.from.map((at, i) => {
      if (!this.convert) return row[at];
      const { kind, required } = this.target[i];
      const value = at < 0 ? null : convertValue(row[at], kind);
      if (value === null && required) return blank(kind);
      // SQLite and MySQL store a zero byte in text, Postgres refuses it.
      return this.dialect === "postgres" && typeof value === "string"
        ? value.replaceAll("\0", "")
        : value;
    });
  }

  leftOut(): LeftOut[] {
    return [...this.lost].map(([column, rows]) => ({
      table: this.table.name,
      column,
      rows,
    }));
  }
}

async function countRows(rows: AsyncIterable<RowValue[]>): Promise<number> {
  let count = 0;
  for await (const _ of rows) count++;
  return count;
}

const sizeOf = (row: RowValue[]) =>
  row.reduce<number>(
    (sum, value) =>
      sum +
      (typeof value === "string" || Buffer.isBuffer(value) ? value.length : 8),
    0,
  );

async function* batches(
  rows: AsyncIterable<RowValue[]>,
  maxRows: number,
): AsyncGenerator<RowValue[][]> {
  let batch: RowValue[][] = [];
  let bytes = 0;
  for await (const row of rows) {
    batch.push(row);
    bytes += sizeOf(row);
    if (batch.length >= maxRows || bytes >= BATCH_BYTES) {
      yield batch;
      batch = [];
      bytes = 0;
    }
  }
  if (batch.length > 0) yield batch;
}

/** Refuses a table twice, and one that is not Termix's. */
function checkTables() {
  const seen = new Set<string>();
  return (table: BackupTable) => {
    if (seen.has(table.name) || !isTermixTable(table.name)) throw damaged();
    seen.add(table.name);
  };
}

/** Writes into an SQLite file nothing else has open. */
export function openSqliteWriter(
  db: Database.Database,
  mode: TableMode,
  steps: FeatureSteps = [],
): DatabaseWriter {
  const exact = mode === "asBackedUp";
  const known = new Map<string, Column[]>(
    describeSqliteTables(db).map(({ name, columns }) => {
      const info = db
        .prepare(
          'SELECT "notnull" AS required, dflt_value AS fallback, pk FROM pragma_table_info(?)',
        )
        .all(name) as Array<{
        required: number;
        fallback: string | null;
        pk: number;
      }>;
      return [
        name,
        columns.map((column, i) => ({
          ...column,
          required: info[i].required === 1 && info[i].pk === 0,
          fallback: info[i].fallback !== null,
        })),
      ];
    }),
  );
  const after: string[] = [];
  const numbers: Array<{ table: string; next: number }> = [];
  const leftOut: LeftOut[] = [];
  const check = checkTables();
  db.pragma("foreign_keys = OFF");
  if (!exact) {
    for (const name of known.keys()) {
      if (!NOT_TRANSLATED.has(name)) {
        db.prepare(`DELETE FROM ${quoteName("sqlite", name)}`).run();
      }
    }
  }
  // better-sqlite3 refuses a string with more than one statement in it.
  const run = (statement: string) => db.prepare(statement).run();
  const bindable = (value: RowValue) => {
    if (typeof value === "boolean") return value ? 1 : 0;
    return Number.isInteger(value) ? BigInt(value as number) : value;
  };
  return {
    async write(table, rows) {
      // Retired tables stay in old SQLite files, so any name is fine here.
      if (exact) {
        if (known.has(table.name)) throw damaged();
        known.set(table.name, table.columns);
        assertSafeDdl(table.create, "sqlite", "table");
        run(table.create);
        for (const statement of table.after) {
          assertSafeDdl(statement, "sqlite", "after");
          after.push(statement);
        }
      } else {
        check(table);
        if (NOT_TRANSLATED.has(table.name)) return countRows(rows);
        if (!known.has(table.name)) {
          const count = await countRows(rows);
          if (count > 0) leftOut.push({ table: table.name, rows: count });
          return count;
        }
      }
      if (EMPTY_AFTER_RESTORE.has(table.name)) return countRows(rows);
      const fit = new Fitting(
        table,
        exact ? null : known.get(table.name)!,
        "sqlite",
      );
      if (table.auto)
        numbers.push({ table: table.name, next: table.auto.next });
      const insert = db.prepare(
        `INSERT INTO ${quoteName("sqlite", table.name)} (${fit.target
          .map(({ name }) => quoteName("sqlite", name))
          .join(", ")}) VALUES (${fit.target.map(() => "?").join(", ")})`,
      );
      const all = db.transaction((batch: RowValue[][]) => {
        for (const row of batch) insert.run(fit.row(row).map(bindable));
      });
      let count = 0;
      for await (const batch of batches(rows, BATCH_ROWS)) {
        all(batch);
        count += batch.length;
      }
      leftOut.push(...fit.leftOut());
      return count;
    },
    async finish() {
      for (const { pluginId, id, checksum } of steps) {
        db.prepare(NOTE_STEP.replace(/\$\d/g, "?")).run(id, checksum, pluginId);
      }
      for (const statement of after) run(statement);
      for (const { table, next } of numbers) {
        const has = db
          .prepare("SELECT 1 FROM sqlite_schema WHERE name = 'sqlite_sequence'")
          .get();
        if (!has) break;
        const changed = db
          .prepare(
            "UPDATE sqlite_sequence SET seq = max(seq, ?) WHERE name = ?",
          )
          .run(next - 1, table).changes;
        const numbered = db
          .prepare(
            "SELECT 1 FROM sqlite_schema WHERE name = ? AND sql LIKE '%autoincrement%'",
          )
          .get(table);
        if (changed === 0 && numbered) {
          db.prepare(
            "INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)",
          ).run(table, next - 1);
        }
      }
      return leftOut;
    },
    abort: async () => {},
  };
}

async function listRemoteTables(session: RemoteSession): Promise<string[]> {
  const where =
    session.dialect === "postgres"
      ? "table_schema = current_schema()"
      : "TABLE_SCHEMA = DATABASE()";
  const rows = await session.query<{ name: string }>(
    `SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE ${where} AND TABLE_TYPE = 'BASE TABLE'`,
  );
  return rows.map(({ name }) => name);
}

/** Drops every Termix table. Other software in the same database stays. */
export async function dropTermixTables(session: RemoteSession): Promise<void> {
  const own = (await listRemoteTables(session)).filter(isTermixTable);
  const cascade = session.dialect === "postgres" ? " CASCADE" : "";
  if (session.dialect === "mysql") {
    await session.query("SET SESSION FOREIGN_KEY_CHECKS = 0");
  }
  for (const name of own) {
    await session.query(
      `DROP TABLE IF EXISTS ${quoteName(session.dialect, name)}${cascade}`,
    );
  }
  if (session.dialect === "postgres") {
    await session.query("DROP TABLE IF EXISTS drizzle.__drizzle_migrations");
  }
}

async function existingColumns(
  session: RemoteSession,
): Promise<Map<string, Column[]>> {
  const rows = await session.query<{
    t: string;
    c: string;
    type: string;
    required: number;
    fallback: number;
  }>(
    session.dialect === "postgres"
      ? `SELECT table_name AS t, column_name AS c, data_type AS type,
                (is_nullable = 'NO')::int AS required,
                (column_default IS NOT NULL OR is_identity = 'YES')::int AS fallback
         FROM information_schema.columns WHERE table_schema = current_schema() ORDER BY ordinal_position`
      : `SELECT TABLE_NAME AS t, COLUMN_NAME AS c, COLUMN_TYPE AS type,
                IS_NULLABLE = 'NO' AS required,
                (COLUMN_DEFAULT IS NOT NULL OR EXTRA <> '') AS fallback
         FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() ORDER BY ORDINAL_POSITION`,
  );
  const tables = new Map<string, Column[]>();
  for (const { t, c, type, required, fallback } of rows) {
    if (!isTermixTable(t)) continue;
    const columns = tables.get(t) ?? [];
    columns.push({
      name: c,
      kind: columnKind(String(type)),
      required: Number(required) === 1,
      fallback: Number(fallback) === 1,
    });
    tables.set(t, columns);
  }
  return tables;
}

// Postgres takes at most 65535 values in one statement.
const MAX_VALUES = 30_000;

/**
 * Writes into Postgres or MySQL. Postgres does it all in one transaction when
 * the tables come from the backup. MySQL commits every table it makes, so when
 * something fails there the tables are dropped again. Only for a database
 * with no users.
 */
export async function openRemoteWriter(
  session: RemoteSession,
  mode: TableMode,
  steps: FeatureSteps = [],
): Promise<DatabaseWriter> {
  const { dialect } = session;
  const exact = mode === "asBackedUp";
  const quote = (name: string) => quoteName(dialect, name);
  const after: string[] = [];
  const numbers: Array<{ table: string; column: string; next: number }> = [];
  const leftOut: LeftOut[] = [];
  const check = checkTables();
  const foreign = new Set(
    (await listRemoteTables(session)).filter((name) => !isTermixTable(name)),
  );

  if (dialect === "mysql") {
    await session.query("SET SESSION FOREIGN_KEY_CHECKS = 0");
    await session.query(
      "SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO'",
    );
  } else {
    await session.query("BEGIN");
    await session.query("SELECT pg_advisory_xact_lock($1)", [0x54524d58]);
  }

  let known = new Map<string, Column[]>();
  if (exact) {
    await dropTermixTables(session);
  } else {
    known = await existingColumns(session);
    if (dialect === "postgres") {
      for (const { table, name, add } of await postgresForeignKeys(session)) {
        await session.query(
          `ALTER TABLE ${quote(table)} DROP CONSTRAINT ${quote(name)}`,
        );
        after.push(add);
      }
    }
    // The migrations put a few rows in, which the backup has too.
    for (const name of known.keys()) {
      if (NOT_TRANSLATED.has(name)) continue;
      await session.query(`DELETE FROM ${quote(name)}`);
    }
  }

  const insert = async (
    name: string,
    columns: Column[],
    batch: RowValue[][],
  ) => {
    const list = columns.map((column) => quote(column.name)).join(", ");
    const values = batch
      .flat()
      .map((value) => (typeof value === "bigint" ? value.toString() : value));
    let at = 0;
    const rows = batch
      .map(
        () =>
          `(${columns.map(() => (dialect === "postgres" ? `$${++at}` : "?")).join(", ")})`,
      )
      .join(", ");
    await session.query(`INSERT INTO ${name} (${list}) VALUES ${rows}`, values);
  };

  return {
    async write(table, rows) {
      check(table);
      if (foreign.has(table.name)) throw damaged();
      let name = quote(table.name);
      if (exact) {
        if (dialect === "postgres" && table.name === MIGRATION_LIST) {
          await session.query("CREATE SCHEMA IF NOT EXISTS drizzle");
          name = `drizzle.${name}`;
          await session.query(
            `CREATE TABLE ${name} (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)`,
          );
        } else {
          assertSafeDdl(table.create, dialect, "table");
          await session.query(table.create);
          for (const statement of table.after) {
            assertSafeDdl(statement, dialect, "after");
            after.push(statement);
          }
        }
      } else {
        if (NOT_TRANSLATED.has(table.name)) return countRows(rows);
        if (!known.has(table.name)) {
          const count = await countRows(rows);
          if (count > 0) leftOut.push({ table: table.name, rows: count });
          return count;
        }
      }
      if (EMPTY_AFTER_RESTORE.has(table.name)) return countRows(rows);
      const fit = new Fitting(
        table,
        exact ? null : known.get(table.name)!,
        dialect,
      );
      if (table.auto) {
        numbers.push({ table: table.name, ...table.auto });
      }
      const maxRows = Math.max(
        1,
        Math.min(BATCH_ROWS, Math.floor(MAX_VALUES / fit.target.length)),
      );
      let count = 0;
      for await (const batch of batches(rows, maxRows)) {
        await insert(
          name,
          fit.target,
          batch.map((row) => fit.row(row)),
        );
        count += batch.length;
      }
      leftOut.push(...fit.leftOut());
      return count;
    },
    async finish() {
      for (const { pluginId, id, checksum } of steps) {
        await session.query(
          dialect === "postgres" ? NOTE_STEP : NOTE_STEP.replace(/\$\d/g, "?"),
          [id, checksum, pluginId],
        );
      }
      for (const statement of after) await session.query(statement);
      for (const { table, column, next } of numbers) {
        if (dialect === "postgres") {
          await session.query(
            "SELECT setval(s::regclass, $3::bigint, false) FROM (SELECT pg_get_serial_sequence($1, $2) AS s) found WHERE s IS NOT NULL",
            [quote(table), column, next],
          );
        } else {
          await session.query(
            `ALTER TABLE ${quote(table)} AUTO_INCREMENT = ${Math.trunc(next)}`,
          );
        }
      }
      if (dialect === "postgres") await session.query("COMMIT");
      return leftOut;
    },
    async abort() {
      if (dialect === "postgres") {
        await session.query("ROLLBACK").catch(() => {});
      }
      if (dialect === "mysql" || !exact) await dropTermixTables(session);
    },
  };
}
