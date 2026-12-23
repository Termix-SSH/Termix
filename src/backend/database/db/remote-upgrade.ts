import { getErrorMessage } from "../../utils/error-message.js";
import { databaseLogger } from "../../logging/logger.js";
import type { DatabaseDialect } from "./dialect.js";
import type { VersionProbe } from "../../upgrade/before-upgrade.js";
import { legacySudoMoves, RETIRED_SETTINGS, REMOTE_RETIRED_COLUMNS, type LegacySudoRow } from "./retired-columns.js";
import { sql, type SQL } from "drizzle-orm";

export function remoteVersionProbe(remote: {
  execute: (query: SQL) => Promise<unknown>;
}): VersionProbe {
  const works = (query: SQL) =>
    remote.execute(query).then(
      () => true,
      () => false,
    );
  return {
    hasTable: (name) =>
      works(sql`SELECT 1 FROM ${sql.identifier(name)} WHERE 1 = 0`),
    hasColumn: (table, column) =>
      works(
        sql`SELECT ${sql.identifier(column)} FROM ${sql.identifier(table)} WHERE 1 = 0`,
      ),
    setting: async (key) => {
      try {
        const result = await remote.execute(
          sql`SELECT value FROM settings WHERE ${sql.identifier("key")} = ${key}`,
        );
        // node-postgres answers { rows }, mysql2 answers [rows, fields].
        const rows = (
          Array.isArray(result)
            ? result[0]
            : (result as { rows?: unknown[] }).rows
        ) as Array<{ value?: string | null }> | undefined;
        return rows?.[0]?.value ?? null;
      } catch {
        return null;
      }
    },
  };
}

function resultRows<T>(result: unknown): T[] {
  // node-postgres returns { rows }, mysql2 returns [rows, fields].
  if (Array.isArray(result)) return result[0] as T[];
  return ((result as { rows?: unknown[] }).rows ?? []) as T[];
}

export async function moveRemoteLegacySudoPasswords(remote: {
  execute: (query: SQL) => Promise<unknown>;
}): Promise<void> {
  let rows: LegacySudoRow[];
  try {
    rows = resultRows<LegacySudoRow>(
      await remote.execute(
        sql`SELECT id, terminal_config, sudo_password FROM ssh_data WHERE terminal_config LIKE '%sudoPassword%'`,
      ),
    );
  } catch {
    // A database created after the column left never had it.
    return;
  }
  for (const move of legacySudoMoves(rows)) {
    await remote.execute(
      sql`UPDATE ssh_data SET sudo_password = ${move.sudoPassword} WHERE id = ${move.id}`,
    );
  }
}

async function dropMysqlForeignKeys(
  remote: { execute: (query: SQL) => Promise<unknown> },
  table: string,
  column: string,
): Promise<void> {
  const keys = resultRows<{ name: string }>(
    await remote.execute(
      sql`SELECT CONSTRAINT_NAME AS name FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${table} AND COLUMN_NAME = ${column} AND REFERENCED_TABLE_NAME IS NOT NULL`,
    ),
  );
  for (const key of keys) {
    await remote.execute(
      sql`ALTER TABLE ${sql.identifier(table)} DROP FOREIGN KEY ${sql.identifier(key.name)}`,
    );
  }
}

/**
 * The columns 2.9.0 left in place without a drizzle migration, so drizzle no
 * longer knows them. Dropped by hand, only where they still exist.
 */
export async function dropRemoteRetired(
  dialect: Exclude<DatabaseDialect, "sqlite">,
  remote: { execute: (query: SQL) => Promise<unknown> },
): Promise<void> {
  const tables = Object.keys(REMOTE_RETIRED_COLUMNS);
  const schema =
    dialect === "postgres" ? sql`current_schema()` : sql`DATABASE()`;
  let present: Array<{ table_name: string; column_name: string }> = [];
  try {
    present = resultRows(
      await remote.execute(
        sql`SELECT table_name AS table_name, column_name AS column_name FROM information_schema.columns WHERE table_schema = ${schema} AND table_name IN (${sql.join(
          tables.map((table) => sql`${table}`),
          sql`, `,
        )})`,
      ),
    );
  } catch (error) {
    databaseLogger.warn("Could not list retired columns", {
      operation: "schema_migration",
      error: getErrorMessage(error),
    });
    return;
  }
  const existing = new Set(
    present.map((row) => `${row.table_name}.${row.column_name}`),
  );
  for (const [table, columns] of Object.entries(REMOTE_RETIRED_COLUMNS)) {
    for (const column of columns) {
      if (!existing.has(`${table}.${column}`)) continue;
      try {
        // Postgres drops a column's foreign keys with it; MySQL refuses.
        if (dialect === "mysql") {
          await dropMysqlForeignKeys(remote, table, column);
        }
        await remote.execute(
          sql`ALTER TABLE ${sql.identifier(table)} DROP COLUMN ${sql.identifier(column)}`,
        );
      } catch (error) {
        databaseLogger.warn(`Failed to drop ${table}.${column}`, {
          operation: "schema_migration",
          error: getErrorMessage(error),
        });
      }
    }
  }
  try {
    await remote.execute(
      sql`DELETE FROM settings WHERE ${sql.identifier("key")} IN (${sql.join(
        RETIRED_SETTINGS.map((key) => sql`${key}`),
        sql`, `,
      )})`,
    );
  } catch (error) {
    databaseLogger.warn("Failed to delete retired settings", {
      operation: "schema_migration",
      error: getErrorMessage(error),
    });
  }
}

