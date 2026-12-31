/**
 * Rows of any table as the database holds them, and the foreign keys between
 * tables. Read from the database itself, so a table a plugin added counts too.
 */

import { sql, type SQL } from "drizzle-orm";
import { exec, query, type RawDb } from "../database/raw-query.js";
import type { DatabaseContext } from "../database/repositories/database-context.js";

export type RawRow = Record<string, unknown>;

export interface ForeignKey {
  table: string;
  column: string;
  target: string;
  targetColumn: string;
  onDelete: "cascade" | "null" | "other";
}

const CHUNK = 500;

function connection(context: DatabaseContext) {
  return {
    dialect: context.dialect,
    db: context.drizzle as unknown as RawDb,
  };
}

function read(context: DatabaseContext, statement: SQL) {
  const { db, dialect } = connection(context);
  return query(db, dialect, statement);
}

function write(context: DatabaseContext, statement: SQL) {
  const { db, dialect } = connection(context);
  return exec(db, dialect, statement);
}

function deleteRule(value: unknown): ForeignKey["onDelete"] {
  const rule = String(value).toUpperCase();
  if (rule === "CASCADE" || rule === "C") return "cascade";
  if (rule === "SET NULL" || rule === "N") return "null";
  return "other";
}

export async function listForeignKeys(
  context: DatabaseContext,
): Promise<ForeignKey[]> {
  const statement =
    context.dialect === "sqlite"
      ? sql`SELECT m.name AS t, k."from" AS c, k."table" AS rt, k."to" AS rc, k.on_delete AS d
            FROM sqlite_master m, pragma_foreign_key_list(m.name) k
            WHERE m.type = 'table'`
      : context.dialect === "postgres"
        ? sql`SELECT c.relname AS t, a.attname AS c, r.relname AS rt, ra.attname AS rc, k.confdeltype AS d
              FROM pg_constraint k
              JOIN pg_class c ON c.oid = k.conrelid
              JOIN pg_namespace n ON n.oid = c.relnamespace
              JOIN pg_class r ON r.oid = k.confrelid
              JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
              JOIN pg_attribute ra ON ra.attrelid = k.confrelid AND ra.attnum = k.confkey[1]
              WHERE k.contype = 'f' AND n.nspname = current_schema()`
        : sql`SELECT k.TABLE_NAME AS t, k.COLUMN_NAME AS c, k.REFERENCED_TABLE_NAME AS rt, k.REFERENCED_COLUMN_NAME AS rc, r.DELETE_RULE AS d
              FROM information_schema.KEY_COLUMN_USAGE k
              JOIN information_schema.REFERENTIAL_CONSTRAINTS r
                ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
               AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
               AND r.TABLE_NAME = k.TABLE_NAME
              WHERE k.TABLE_SCHEMA = DATABASE() AND k.REFERENCED_TABLE_NAME IS NOT NULL`;
  return (await read(context, statement)).map((row) => ({
    table: String(row.t),
    column: String(row.c),
    target: String(row.rt),
    targetColumn: String(row.rc ?? "id"),
    onDelete: deleteRule(row.d),
  }));
}

export async function listColumns(
  context: DatabaseContext,
  table: string,
): Promise<Set<string>> {
  const rows = await read(
    context,
    context.dialect === "sqlite"
      ? sql`SELECT name AS c FROM pragma_table_info(${table})`
      : context.dialect === "postgres"
        ? sql`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ${table}`
        : sql`SELECT COLUMN_NAME AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ${table}`,
  );
  return new Set(rows.map((row) => String(row.c)));
}

function valueList(values: unknown[]): SQL {
  return sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );
}

export async function selectRows(
  context: DatabaseContext,
  table: string,
  column: string,
  values: unknown[],
  where?: SQL,
): Promise<RawRow[]> {
  const rows: RawRow[] = [];
  for (let at = 0; at < values.length; at += CHUNK) {
    const part = valueList(values.slice(at, at + CHUNK));
    rows.push(
      ...(await read(
        context,
        sql`SELECT * FROM ${sql.identifier(table)} WHERE ${sql.identifier(column)} IN (${part})${where ? sql` AND ${where}` : sql``}`,
      )),
    );
  }
  return rows;
}

/** The values with at most `max` rows, without reading those rows. */
export async function valuesUpTo(
  context: DatabaseContext,
  table: string,
  column: string,
  values: unknown[],
  max: number,
): Promise<unknown[]> {
  const over = new Set<string>();
  for (let at = 0; at < values.length; at += CHUNK) {
    const part = valueList(values.slice(at, at + CHUNK));
    const name = sql.identifier(column);
    const rows = await read(
      context,
      sql`SELECT ${name} AS v FROM ${sql.identifier(table)} WHERE ${name} IN (${part}) GROUP BY ${name} HAVING COUNT(*) > ${max}`,
    );
    for (const row of rows) over.add(String(row.v));
  }
  return values.filter((value) => !over.has(String(value)));
}

export async function rowExists(
  context: DatabaseContext,
  table: string,
  column: string,
  value: unknown,
): Promise<boolean> {
  return (
    (
      await read(
        context,
        sql`SELECT 1 AS n FROM ${sql.identifier(table)} WHERE ${sql.identifier(column)} = ${value} LIMIT 1`,
      )
    ).length > 0
  );
}

/** A database moved from another engine may hold 1 where this one has true. */
function bindable(context: DatabaseContext, value: unknown): unknown {
  if (context.dialect === "sqlite" && typeof value === "boolean") {
    return value ? 1 : 0;
  }
  return value ?? null;
}

export async function insertRow(
  context: DatabaseContext,
  table: string,
  row: RawRow,
): Promise<void> {
  const columns = Object.keys(row);
  await write(
    context,
    sql`INSERT INTO ${sql.identifier(table)} (${sql.join(
      columns.map((column) => sql.identifier(column)),
      sql`, `,
    )}) VALUES (${valueList(columns.map((column) => bindable(context, row[column])))})`,
  );
}

export async function updateRow(
  context: DatabaseContext,
  table: string,
  id: unknown,
  values: RawRow,
  where?: SQL,
): Promise<void> {
  const sets = Object.entries(values).map(
    ([column, value]) =>
      sql`${sql.identifier(column)} = ${bindable(context, value)}`,
  );
  await write(
    context,
    sql`UPDATE ${sql.identifier(table)} SET ${sql.join(sets, sql`, `)} WHERE ${sql.identifier("id")} = ${id}${where ? sql` AND ${where}` : sql``}`,
  );
}

export async function deleteRow(
  context: DatabaseContext,
  table: string,
  id: unknown,
): Promise<void> {
  await write(
    context,
    sql`DELETE FROM ${sql.identifier(table)} WHERE ${sql.identifier("id")} = ${id}`,
  );
}
