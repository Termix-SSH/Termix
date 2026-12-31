/** Statements on tables that have no schema object here, on every engine. */

import type { SQL } from "drizzle-orm";
import type { DatabaseDialect } from "./db/dialect.js";

export interface RawDb {
  all?: (query: SQL) => Promise<Array<Record<string, unknown>>>;
  run?: (query: SQL) => Promise<unknown>;
  execute?: (query: SQL) => Promise<unknown>;
}

export async function rawDb(): Promise<RawDb> {
  const { getDb } = await import("./db/connection.js");
  return getDb() as unknown as RawDb;
}

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  // node-postgres answers { rows }, mysql2 answers [rows, fields].
  if (Array.isArray(result)) {
    return (Array.isArray(result[0]) ? result[0] : result) as Array<
      Record<string, unknown>
    >;
  }
  return ((result as { rows?: unknown[] }).rows ?? []) as Array<
    Record<string, unknown>
  >;
}

export async function query(
  db: RawDb,
  dialect: DatabaseDialect,
  statement: SQL,
): Promise<Array<Record<string, unknown>>> {
  if (dialect === "sqlite") return db.all!(statement);
  return rowsOf(await db.execute!(statement));
}

export async function exec(
  db: RawDb,
  dialect: DatabaseDialect,
  statement: SQL,
): Promise<void> {
  if (dialect === "sqlite") await db.run!(statement);
  else await db.execute!(statement);
}
