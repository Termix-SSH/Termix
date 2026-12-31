import { sql } from "drizzle-orm";
import { resolveDatabaseDialect } from "../database/db/dialect.js";
import { runStatement } from "../crypto/migration/raw-rows.js";

/** Each database stores a yes its own way. */
export function isOn(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "t";
}

/** Explicit ids leave a Postgres sequence behind them. */
export async function syncIdSequence(table: string): Promise<void> {
  if (resolveDatabaseDialect() !== "postgres") return;
  await runStatement(
    sql`SELECT setval(pg_get_serial_sequence(${table}, 'id'), (SELECT COALESCE(MAX(id), 1) FROM ${sql.identifier(table)}))`,
  );
}
