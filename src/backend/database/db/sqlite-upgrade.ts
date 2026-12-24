import { repairSessionRecordingColumns } from "../../upgrade/session-recording-schema-migration.js";
import { repairSyncIdColumns } from "../../upgrade/sync-id-schema-migration.js";
import { getErrorMessage } from "../../utils/error-message.js";
import Database from "better-sqlite3";
import { databaseLogger } from "../../logging/logger.js";
import { createPerformanceIndexes } from "./performance-indexes.js";
import { SYSTEM_ROLE_DEFAULTS } from "../../rbac/permission-catalog.js";
import { isEmbeddedBackend } from "../../http/embedded-host.js";
import { syncIdIndexStatements } from "./sync-id-index.js";
import { addColumnIfNotExists as addColumn, dropRetiredColumns, enforceUniqueUsernames } from "./sqlite-alter.js";

/** Columns added after 26.10.0, the oldest version this one opens. */
const NEW_COLUMNS: Array<[table: string, column: string, definition: string]> = [
  ["api_keys", "scopes", "TEXT"],
  ["api_keys", "host_ids", "TEXT"],
  ["api_keys", "auto_approve", "INTEGER NOT NULL DEFAULT 0"],
  ["api_keys", "allowed_addresses", "TEXT"],
  ["audit_logs", "prev_hash", "TEXT"],
  ["audit_logs", "hash", "TEXT"],
  ["plugins", "run_unisolated", "INTEGER NOT NULL DEFAULT 0"],
  ["sessions", "restriction", "TEXT"],
  ["sessions", "idle_timeout", "INTEGER"],
  ["ssh_credentials", "local_only", "INTEGER NOT NULL DEFAULT 0"],
  ["ssh_credentials", "secret_changed_at", "TEXT"],
  ["ssh_credentials", "secret_reminder", "TEXT"],
  ["ssh_credentials", "secret_reminder_sent_at", "TEXT"],
  ["ssh_data", "color", "TEXT"],
  ["ssh_data", "icon", "TEXT"],
  ["ssh_data", "host_key_changed_at", "TEXT"],
  ["ssh_data", "host_key_trusted_by", "TEXT"],
  ["ssh_data", "custom_fields", "TEXT"],
  ["user_open_tabs", "tab_group", "TEXT"],
  ["user_preferences", "ui_font", "TEXT"],
  ["user_preferences", "date_format", "TEXT"],
  ["user_preferences", "layout_id", "TEXT"],
  ["user_preferences", "theme_id", "TEXT"],
  ["users", "display_name", "TEXT"],
  ["users", "email", "TEXT"],
  ["users", "disabled_at", "TEXT"],
  ["users", "disabled_reason", "TEXT"],
  ["users", "last_login_at", "TEXT"],
  ["users", "managed_by", "TEXT"],
];

/** Brings a SQLite file from 26.10.0 or newer to today's schema. */
export const migrateSchema = (sqlite: Database.Database) => {
  repairSessionRecordingColumns(sqlite);
  repairSyncIdColumns(sqlite);

  for (const [table, column, definition] of NEW_COLUMNS) {
    const added = addColumn(sqlite, table, column, definition);
    if (added && column === "secret_changed_at") {
      // A secret never edited since it was made is as old as the row.
      sqlite.exec(
        "UPDATE ssh_credentials SET secret_changed_at = created_at WHERE updated_at = created_at",
      );
    }
  }

  enforceUniqueUsernames(sqlite);
  try {
    sqlite.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users (email)",
    );
  } catch (error) {
    databaseLogger.warn("Failed to index users.email", {
      operation: "schema_migration",
      error: getErrorMessage(error),
    });
  }

  try {
    const systemRoles = Object.entries(SYSTEM_ROLE_DEFAULTS).map(
      ([name, defaults]) => ({
        name,
        displayName: `rbac.roles.${name}`,
        description: defaults.description,
        permissions: JSON.stringify(defaults.permissions),
      }),
    );

    // Route-level RBAC needs the permission lists to exist; roles seeded by
    // earlier versions carried NULL there. Backfill only NULL so an admin's
    // edits to these roles are never overwritten.
    const backfillPermissions = sqlite.prepare(
      "UPDATE roles SET permissions = ? WHERE name = ? AND is_system = 1 AND permissions IS NULL",
    );
    for (const role of systemRoles) {
      backfillPermissions.run(role.permissions, role.name);
    }

    for (const role of systemRoles) {
      const existingRole = sqlite.prepare("SELECT id FROM roles WHERE name = ?").get(role.name);
      if (!existingRole) {
        try {
          sqlite.prepare(`
            INSERT INTO roles (name, display_name, description, is_system, permissions)
            VALUES (?, ?, ?, 1, ?)
          `).run(role.name, role.displayName, role.description, role.permissions);
        } catch (insertError) {
          databaseLogger.warn(`Failed to create system role: ${role.name}`, {
            operation: "schema_migration",
            error: insertError,
          });
        }
      }
    }

    try {
      const adminUsers = sqlite.prepare("SELECT id FROM users WHERE is_admin = 1").all() as { id: string }[];
      const normalUsers = sqlite.prepare("SELECT id FROM users WHERE is_admin = 0").all() as { id: string }[];

      const adminRole = sqlite.prepare("SELECT id FROM roles WHERE name = 'admin'").get() as { id: number } | undefined;
      const userRole = sqlite.prepare("SELECT id FROM roles WHERE name = 'user'").get() as { id: number } | undefined;

      if (adminRole) {
        const insertUserRole = sqlite.prepare(`
          INSERT OR IGNORE INTO user_roles (user_id, role_id, granted_at)
          VALUES (?, ?, CURRENT_TIMESTAMP)
        `);

        for (const admin of adminUsers) {
          try {
            insertUserRole.run(admin.id, adminRole.id);
          } catch {
            // Ignore duplicate errors
          }
        }
      }

      if (userRole) {
        const insertUserRole = sqlite.prepare(`
          INSERT OR IGNORE INTO user_roles (user_id, role_id, granted_at)
          VALUES (?, ?, CURRENT_TIMESTAMP)
        `);

        for (const user of normalUsers) {
          try {
            insertUserRole.run(user.id, userRole.id);
          } catch {
            // Ignore duplicate errors
          }
        }
      }
    } catch (migrationError) {
      databaseLogger.warn("Failed to migrate existing users to roles", {
        operation: "schema_migration",
        error: migrationError,
      });
    }
  } catch (seedError) {
    databaseLogger.warn("Failed to seed system roles", {
      operation: "schema_migration",
      error: seedError,
    });
  }

  // Sync matches rows across two databases by sync_id, so every row needs one.
  const syncIdTables = ["ssh_data", "ssh_credentials", "ssh_folders"];

  for (const table of syncIdTables) {
    try {
      const result = sqlite
        .prepare(
          `UPDATE ${table} SET sync_id = lower(hex(randomblob(16))) WHERE sync_id IS NULL`,
        )
        .run();
      if (result.changes > 0) {
        databaseLogger.info(
          `Backfilled sync_id for ${result.changes} row(s) in ${table}`,
          { operation: "sync_id_backfill", table },
        );
      }
      for (const statement of syncIdIndexStatements(
        table,
        isEmbeddedBackend(),
      )) {
        sqlite.exec(statement);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      databaseLogger.warn(
        `Failed to backfill sync_id for ${table}: ${message}`,
        {
          operation: "sync_id_backfill",
          table,
        },
      );
    }
  }

  dropRetiredColumns(sqlite);

  // Runs last so every table and column added above already exists.
  createPerformanceIndexes(sqlite);

  databaseLogger.success("Schema migration completed", {
    operation: "schema_migration",
  });
};

// Reclaim large amounts of space left by retention pruning.
const VACUUM_FREELIST_COUNT_THRESHOLD = 2000;
const VACUUM_FREELIST_RATIO_THRESHOLD = 0.5;

export function vacuumIfFreelistBloated(sqlite: Database.Database): void {
  try {
    const pageCount = sqlite.pragma("page_count", { simple: true }) as number;
    const freelistCount = sqlite.pragma("freelist_count", {
      simple: true,
    }) as number;
    if (pageCount <= 0) return;

    const freelistRatio = freelistCount / pageCount;
    if (
      freelistCount < VACUUM_FREELIST_COUNT_THRESHOLD ||
      freelistRatio < VACUUM_FREELIST_RATIO_THRESHOLD
    ) {
      return;
    }

    databaseLogger.info("Reclaiming bloated SQLite freelist on startup", {
      operation: "db_startup_vacuum",
      pageCount,
      freelistCount,
      freelistRatio,
    });
    sqlite.exec("VACUUM");
  } catch (error) {
    databaseLogger.warn("Failed to vacuum database on startup", {
      operation: "db_startup_vacuum_failed",
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

