import { getErrorMessage } from "../../utils/error-message.js";
import Database from "better-sqlite3";
import { databaseLogger } from "../../logging/logger.js";

/**
 * Most failed steps are only worth a warning. With a full or read only disk
 * the rest would fail too and leave half an upgrade, so the start stops and
 * the next one does all of it.
 */
export function stopIfUnwritable(error: unknown): void {
  const { code } = error as { code?: unknown };
  if (/^SQLITE_(FULL|IOERR|READONLY|NOMEM)/.test(String(code))) throw error;
}

/** The steps sqlite-upgrade.ts is made of. */
export const addColumnIfNotExists = (
  sqlite: Database.Database,
  table: string,
  column: string,
  definition: string,
): boolean => {
  try {
    sqlite
      .prepare(
        `SELECT "${column}"
                        FROM ${table} LIMIT 1`,
      )
      .get();
    return false;
  } catch {
    try {
      sqlite.exec(`ALTER TABLE ${table}
                ADD COLUMN "${column}" ${definition};`);
      return true;
    } catch (alterError) {
      stopIfUnwritable(alterError);
      const message =
        getErrorMessage(alterError);
      databaseLogger.warn(
        `Failed to add column ${column} to ${table}: ${message}`,
        {
          operation: "schema_migration",
          table,
          column,
        },
      );
      return false;
    }
  }
};

const columnNames = (sqlite: Database.Database, table: string): string[] =>
  (
    sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{
      name: string;
    }>
  ).map((col) => col.name);

/**
 * Columns older versions had, empty since 26.10.0. ssh_data.vault_profile_id
 * has a foreign key that follows the Vault plugin's rename of vault_profiles,
 * and once that table is gone SQLite refuses every write to ssh_data.
 * Columns that can still hold something are in upgrade/retired-columns.ts.
 */
const RETIRED_COLUMNS: Array<[table: string, column: string]> = [
  ["ssh_data", "vault_profile_id"],
  ["plugin_install_counts", "source"],
  ["host_access", "override_credential_id"],
];

/** Databases made by 27.1.0-beta.1 name the column in a table wide foreign key, which SQLite can't drop. */
const heldByForeignKey = (
  sqlite: Database.Database,
  table: string,
  column: string,
): boolean =>
  (
    sqlite
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
      .pluck()
      .get(table) as string
  ).includes(`FOREIGN KEY (${column})`);

export const dropRetiredColumns = (sqlite: Database.Database) => {
  for (const [table, column] of RETIRED_COLUMNS) {
    if (!columnNames(sqlite, table).includes(column)) continue;
    if (heldByForeignKey(sqlite, table, column)) continue;
    try {
      sqlite.exec(`ALTER TABLE ${table} DROP COLUMN "${column}"`);
    } catch (error) {
      stopIfUnwritable(error);
      databaseLogger.warn(`Failed to drop ${table}.${column}`, {
        operation: "schema_migration",
        error: getErrorMessage(error),
      });
    }
  }
};

// Registration checked for a taken username and then inserted with nothing
// enforcing it, so concurrent sign-ups could create two accounts with one
// name, and every lookup by username picked between them arbitrarily. Later
// duplicates are renamed rather than deleted, so no account is lost.
export const enforceUniqueUsernames = (sqlite: Database.Database) => {
  try {
    sqlite.exec(`
      WITH ranked AS MATERIALIZED (
        SELECT id, username,
          ROW_NUMBER() OVER (ORDER BY registered_at, id) AS sequence,
          ROW_NUMBER() OVER (PARTITION BY username ORDER BY registered_at, id) AS occurrence
        FROM users
      ), candidates AS (
        SELECT 0 AS candidate UNION ALL SELECT sequence FROM ranked
      ), available AS (
        SELECT MIN(candidate) AS candidate FROM candidates
        WHERE NOT EXISTS (
          SELECT 1 FROM ranked WHERE username LIKE 'termix-recovered-' || candidate || '-' || '%'
        )
      )
      UPDATE users SET username = 'termix-recovered-' || (SELECT candidate FROM available) || '-' || ranked.sequence
      FROM ranked WHERE ranked.id = users.id AND ranked.occurrence > 1;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (username);
    `);
  } catch (error) {
    stopIfUnwritable(error);
    databaseLogger.warn("Failed to enforce unique usernames", {
      operation: "schema_migration",
      error: getErrorMessage(error),
    });
  }
};
