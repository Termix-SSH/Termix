import { repairSessionRecordingColumns } from "../../upgrade/session-recording-schema-migration.js";
import { repairSyncIdColumns } from "../../upgrade/sync-id-schema-migration.js";
import { getErrorMessage } from "../../utils/error-message.js";
import Database from "better-sqlite3";
import { databaseLogger } from "../../logging/logger.js";
import { createPerformanceIndexes } from "./performance-indexes.js";
import { isEmbeddedBackend } from "../../http/embedded-host.js";
import { NEW_COLUMNS } from "./new-columns.js";
import { syncIdIndexStatements } from "./sync-id-index.js";
import { addColumnIfNotExists as addColumn, dropRetiredColumns, enforceUniqueUsernames, stopIfUnwritable } from "./sqlite-alter.js";

/** Brings a SQLite file from 26.10.0 or newer to today's schema. */
export const migrateSchema = (sqlite: Database.Database) => {
  // All or nothing, so a start that is cut off leaves no half filled column.
  sqlite.transaction(() => changeSchema(sqlite))();

  // Runs last so every table and column added above already exists.
  createPerformanceIndexes(sqlite);

  databaseLogger.success("Schema migration completed", {
    operation: "schema_migration",
  });
};

const changeSchema = (sqlite: Database.Database) => {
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
    stopIfUnwritable(error);
    databaseLogger.warn("Failed to index users.email", {
      operation: "schema_migration",
      error: getErrorMessage(error),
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
      stopIfUnwritable(e);
      const message = getErrorMessage(e);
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
      error: getErrorMessage(error),
    });
  }
}

