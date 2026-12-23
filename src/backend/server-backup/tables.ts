/**
 * What a table looks like in a backup, and which tables are Termix's own. A
 * Postgres or MySQL database can be shared with other software, whose tables
 * are never read, dropped or written.
 */

import { getTableName, is, Table } from "drizzle-orm";
import { LEGACY_TABLE_OWNERS } from "@termix-ssh/plugin-sdk/db";
import type { DatabaseDialect } from "../database/db/dialect.js";
import * as schema from "../database/db/schema.js";
import { damaged } from "./problem.js";
import { columnKind, type ColumnKind, type RowValue } from "./rows.js";

export interface BackupTable {
  name: string;
  columns: Array<{ name: string; type: string; kind: ColumnKind }>;
  /** The statement that makes it, for the same type of database. */
  create: string;
  /** Indexes and foreign keys, which come after the rows. */
  after: string[];
  /** The column numbered by the database, and the next number. */
  auto: { column: string; next: number } | null;
}

export interface DatabaseReader {
  dialect: DatabaseDialect;
  /** "mysql" and "mariadb" do not take each other's statements. */
  flavor: string;
  tables: BackupTable[];
  rows(table: BackupTable): AsyncIterable<RowValue[]>;
  close(): Promise<void>;
}

/** Drizzle's own list of the migrations that ran on Postgres and MySQL. */
export const MIGRATION_LIST = "__drizzle_migrations";

/** Kept in the backup, but never put back: everyone signs in again. */
export const EMPTY_AFTER_RESTORE = new Set(["sessions", "frame_registrations"]);

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export function quoteName(dialect: DatabaseDialect, name: string): string {
  if (!NAME.test(name))
    throw damaged(`"${name}" is not a table or column name`);
  return dialect === "mysql" ? "`" + name + "`" : `"${name}"`;
}

let core: Set<string> | null = null;

export function isTermixTable(name: string): boolean {
  core ??= new Set([
    ...Object.values(schema)
      .filter((value) => is(value, Table))
      .map((table) => getTableName(table as Table)),
    ...Object.keys(LEGACY_TABLE_OWNERS),
    // Made by an old migration, and no longer in the schema.
    "notification_channels",
    MIGRATION_LIST,
  ]);
  return core.has(name) || name.startsWith("p_");
}

/** Reads the head of a table from a file, which may say anything. */
export function parseBackupTable(head: Record<string, unknown>): BackupTable {
  const { name, columns, create, after, auto } = head;
  if (typeof name !== "string" || !NAME.test(name)) throw damaged();
  if (/^sqlite_/i.test(name)) throw damaged();
  if (!Array.isArray(columns) || columns.length === 0) throw damaged();
  const seen = new Set<string>();
  const parsed = columns.map((column: { name?: unknown; type?: unknown }) => {
    const { name: id, type } = column ?? {};
    if (typeof id !== "string" || !NAME.test(id) || seen.has(id)) {
      throw damaged();
    }
    if (typeof type !== "string") throw damaged();
    seen.add(id);
    return { name: id, type, kind: columnKind(type) };
  });
  if (typeof create !== "string" || !Array.isArray(after)) throw damaged();
  let next: BackupTable["auto"] = null;
  if (auto !== null) {
    const value = auto as { column?: unknown; next?: unknown };
    if (
      typeof value?.column !== "string" ||
      !seen.has(value.column) ||
      !Number.isSafeInteger(value.next) ||
      (value.next as number) < 1
    ) {
      throw damaged();
    }
    next = { column: value.column, next: value.next as number };
  }
  return {
    name,
    columns: parsed,
    create,
    after: after as string[],
    auto: next,
  };
}
