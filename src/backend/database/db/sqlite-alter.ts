import { getErrorMessage } from "../../utils/error-message.js";
import Database from "better-sqlite3";
import { databaseLogger } from "../../logging/logger.js";
import { LEGACY_USERNAME_PLACEHOLDER_UPDATES, legacySudoMoves, RETIRED_COLUMNS, RETIRED_SETTINGS, type LegacySudoRow } from "./retired-columns.js";

/** The steps sqlite-upgrade.ts is made of. SQLite can change little in place, so some rebuild a table. */
export const addColumnIfNotExists = (
  sqlite: Database.Database,
  table: string,
  column: string,
  definition: string,
) => {
  try {
    sqlite
      .prepare(
        `SELECT "${column}"
                        FROM ${table} LIMIT 1`,
      )
      .get();
  } catch {
    try {
      sqlite.exec(`ALTER TABLE ${table}
                ADD COLUMN "${column}" ${definition};`);
    } catch (alterError) {
      const message =
        alterError instanceof Error ? alterError.message : String(alterError);
      databaseLogger.warn(
        `Failed to add column ${column} to ${table}: ${message}`,
        {
          operation: "schema_migration",
          table,
          column,
        },
      );
    }
  }
};

/**
 * Drops the NOT NULL on plugin_permission_grants.granted_by.
 *
 * A bundled grant is made by the install rather than by a person, so there is
 * no user id to record. SQLite cannot relax a constraint in place, so the
 * table is rebuilt; it only ever holds a handful of rows.
 */
export const relaxPluginGrantGrantedBy = (sqlite: Database.Database) => {
  try {
    const sql = sqlite
      .prepare(
        `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'plugin_permission_grants'`,
      )
      .get() as { sql?: string } | undefined;

    if (!sql?.sql || !/granted_by\s+TEXT\s+NOT\s+NULL/i.test(sql.sql)) {
      return;
    }

    sqlite.exec(`
      PRAGMA foreign_keys=OFF;
      BEGIN;
      CREATE TABLE plugin_permission_grants_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          plugin_id TEXT NOT NULL,
          capability TEXT NOT NULL,
          granted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          granted_by TEXT,
          source TEXT NOT NULL DEFAULT 'admin',
          UNIQUE (plugin_id, capability),
          FOREIGN KEY (plugin_id) REFERENCES plugins (id) ON DELETE CASCADE,
          FOREIGN KEY (granted_by) REFERENCES users (id) ON DELETE CASCADE
      );
      INSERT INTO plugin_permission_grants_new
          (id, plugin_id, capability, granted_at, granted_by, source)
          SELECT id, plugin_id, capability, granted_at, granted_by, 'admin'
          FROM plugin_permission_grants;
      DROP TABLE plugin_permission_grants;
      ALTER TABLE plugin_permission_grants_new RENAME TO plugin_permission_grants;
      COMMIT;
      PRAGMA foreign_keys=ON;
    `);

    databaseLogger.info(
      "Relaxed plugin_permission_grants.granted_by to allow bundled grants",
      { operation: "schema_migration" },
    );
  } catch (error) {
    if (sqlite.inTransaction) sqlite.exec("ROLLBACK");
    sqlite.pragma("foreign_keys = ON");
    databaseLogger.warn(
      `Failed to relax plugin_permission_grants.granted_by: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { operation: "schema_migration" },
    );
  }
};

export const columnNames = (sqlite: Database.Database, table: string): string[] =>
  (
    sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{
      name: string;
    }>
  ).map((col) => col.name);

/**
 * ssh_folders.credential_id became the folder's auth default. It carries a
 * foreign key, which ALTER TABLE DROP COLUMN refuses, so the table is rebuilt.
 */
const dropFolderCredentialColumn = (sqlite: Database.Database) => {
  const columns = columnNames(sqlite, "ssh_folders");
  if (!columns.includes("credential_id")) return;

  const kept = [
    "id",
    "user_id",
    "name",
    "color",
    "icon",
    "sort_order",
    "sync_id",
    "local_only",
    "created_at",
    "updated_at",
  ].filter((name) => columns.includes(name));
  const list = kept.map((name) => `"${name}"`).join(", ");

  sqlite.exec("PRAGMA foreign_keys = OFF");
  try {
    sqlite.exec(`
      BEGIN;
      CREATE TABLE ssh_folders_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id TEXT NOT NULL,
          name TEXT NOT NULL,
          color TEXT,
          icon TEXT,
          sort_order INTEGER,
          sync_id TEXT,
          local_only INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
      );
      INSERT INTO ssh_folders_new (${list}) SELECT ${list} FROM ssh_folders;
      DROP TABLE ssh_folders;
      ALTER TABLE ssh_folders_new RENAME TO ssh_folders;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_ssh_folders_sync_id ON ssh_folders(sync_id);
      COMMIT;
    `);
  } catch (error) {
    if (sqlite.inTransaction) sqlite.exec("ROLLBACK");
    databaseLogger.warn("Failed to drop ssh_folders.credential_id", {
      operation: "schema_migration",
      error: getErrorMessage(error),
    });
  } finally {
    sqlite.exec("PRAGMA foreign_keys = ON");
  }
};

const moveLegacySudoPasswords = (sqlite: Database.Database) => {
  if (!columnNames(sqlite, "ssh_data").includes("terminal_config")) return;
  try {
    const rows = sqlite
      .prepare(
        "SELECT id, terminal_config, sudo_password FROM ssh_data WHERE terminal_config LIKE '%sudoPassword%'",
      )
      .all() as LegacySudoRow[];
    const update = sqlite.prepare(
      "UPDATE ssh_data SET sudo_password = ? WHERE id = ?",
    );
    for (const move of legacySudoMoves(rows)) {
      update.run(move.sudoPassword, move.id);
    }
  } catch (error) {
    databaseLogger.warn("Failed to move legacy sudo passwords", {
      operation: "schema_migration",
      error: getErrorMessage(error),
    });
  }
};

export const dropRetiredColumns = (sqlite: Database.Database) => {
  moveLegacySudoPasswords(sqlite);
  for (const [table, retired] of Object.entries(RETIRED_COLUMNS)) {
    const columns = new Set(columnNames(sqlite, table));
    for (const column of retired) {
      if (!columns.has(column)) continue;
      try {
        sqlite.exec(`ALTER TABLE ${table} DROP COLUMN "${column}"`);
      } catch (error) {
        databaseLogger.warn(`Failed to drop ${table}.${column}`, {
          operation: "schema_migration",
          error: getErrorMessage(error),
        });
      }
    }
  }
  dropFolderCredentialColumn(sqlite);

  // 2.8 spelled $external.username as $oidc.preferred_username.
  for (const statement of LEGACY_USERNAME_PLACEHOLDER_UPDATES) {
    try {
      sqlite.exec(statement);
    } catch (error) {
      databaseLogger.warn("Failed to rename a legacy username placeholder", {
        operation: "schema_migration",
        error: getErrorMessage(error),
      });
    }
  }

  try {
    sqlite
      .prepare(
        `DELETE FROM settings WHERE key IN (${RETIRED_SETTINGS.map(() => "?").join(", ")})`,
      )
      .run(...RETIRED_SETTINGS);
  } catch (error) {
    databaseLogger.warn("Failed to delete retired settings", {
      operation: "schema_migration",
      error: getErrorMessage(error),
    });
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
    databaseLogger.warn("Failed to enforce unique usernames", {
      operation: "schema_migration",
      error: getErrorMessage(error),
    });
  }
};

export function rebuildTable(sqlite: Database.Database, work: () => void): void {
  sqlite.pragma("foreign_keys = OFF");
  try {
    sqlite.transaction(work)();
  } finally {
    sqlite.pragma("foreign_keys = ON");
  }
}

