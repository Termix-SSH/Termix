import { getErrorMessage } from "../../utils/error-message.js";
import { databaseLogger } from "../../logging/logger.js";
import type { DatabaseDialect } from "./dialect.js";
import type { VersionProbe } from "../../upgrade/before-upgrade.js";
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
    addSetting: async (key, value) => {
      await remote.execute(
        sql`INSERT INTO settings (${sql.identifier("key")}, value) VALUES (${key}, ${value})`,
      );
    },
  };
}

function resultRows<T>(result: unknown): T[] {
  // node-postgres returns { rows }, mysql2 returns [rows, fields].
  if (Array.isArray(result)) return result[0] as T[];
  return ((result as { rows?: unknown[] }).rows ?? []) as T[];
}

/** MySQL refuses to drop a column while a foreign key uses it. */
export async function dropMysqlForeignKeys(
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
 * Drops ssh_data.vault_profile_id, which 26.10.0 still had. Its foreign key
 * follows the Vault plugin's rename of vault_profiles and stops that table
 * from ever going away. Drizzle never knew the column was removed.
 */
export async function dropRemoteRetired(
  dialect: Exclude<DatabaseDialect, "sqlite">,
  remote: { execute: (query: SQL) => Promise<unknown> },
): Promise<void> {
  try {
    if (
      !(await remoteVersionProbe(remote).hasColumn(
        "ssh_data",
        "vault_profile_id",
      ))
    ) {
      return;
    }
    // Postgres drops a column's foreign keys with it; MySQL refuses.
    if (dialect === "mysql") {
      await dropMysqlForeignKeys(remote, "ssh_data", "vault_profile_id");
    }
    await remote.execute(sql`ALTER TABLE ssh_data DROP COLUMN vault_profile_id`);
  } catch (error) {
    databaseLogger.warn("Failed to drop ssh_data.vault_profile_id", {
      operation: "schema_migration",
      error: getErrorMessage(error),
    });
  }
}
