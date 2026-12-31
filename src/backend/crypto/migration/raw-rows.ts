/**
 * Raw SQL for boot migrations that read columns schema.ts no longer declares.
 *
 * getDb() is typed as the SQLite database, but on Postgres and MySQL it is
 * that engine's drizzle instance, which has execute() instead of all() and
 * run(). These two pick whichever exists.
 */

import { sql, type SQL } from "drizzle-orm";
import { getDb } from "../../database/db/connection.js";

type AnyDb = {
  all?: (query: SQL) => Promise<unknown[]> | unknown[];
  run?: (query: SQL) => unknown;
  execute?: (query: SQL) => Promise<unknown>;
};

export async function selectRows<T>(query: SQL): Promise<T[]> {
  const db = getDb() as unknown as AnyDb;
  if (typeof db.all === "function") return (await db.all(query)) as T[];
  const result = await db.execute!(query);
  // node-postgres returns { rows }, mysql2 returns [rows, fields].
  if (Array.isArray(result)) return result[0] as T[];
  return ((result as { rows?: unknown[] }).rows ?? []) as T[];
}

export async function runStatement(query: SQL): Promise<void> {
  const db = getDb() as unknown as AnyDb;
  if (typeof db.run === "function") {
    await db.run(query);
    return;
  }
  await db.execute!(query);
}

/**
 * selectRows for a boot copy out of a column schema.ts no longer declares. A
 * database created after the column left never had it, so a failed read
 * means there is nothing to copy rather than an error.
 */
export async function selectLegacyRows<T>(query: SQL): Promise<T[]> {
  try {
    return await selectRows<T>(query);
  } catch {
    return [];
  }
}

export async function tableExists(name: string): Promise<boolean> {
  try {
    await selectRows(sql`SELECT 1 FROM ${sql.identifier(name)} WHERE 1 = 0`);
    return true;
  } catch {
    return false;
  }
}
