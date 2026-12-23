import { getErrorMessage } from "../../utils/error-message.js";
import { drizzle } from "drizzle-orm/better-sqlite3";
import Database from "better-sqlite3";
import * as schema from "./schema.js";
import fs from "fs";
import path from "path";
import { databaseLogger } from "../../logging/logger.js";
import { openSqliteFile } from "./sqlite-file.js";
import { DatabaseSaveTrigger } from "../database-save-trigger.js";
import { resolveDatabaseDialect, type DatabaseDialect } from "./dialect.js";
import { connectRemoteDatabase } from "./connect.js";
import { runRemoteMigrations } from "./migrate.js";
import { assertNotPre29Database } from "./upgrade-guard.js";
import type { VersionProbe } from "../../upgrade/before-upgrade.js";
import { sql, type SQL } from "drizzle-orm";
import type { PortableDatabase } from "../repositories/database-context.js";
import { CREATE_TABLES } from "./sqlite-tables.js";
import { rawSettings } from "./sqlite-settings.js";
import { columnNames } from "./sqlite-alter.js";
import { migrateSchema, vacuumIfFreelistBloated } from "./sqlite-upgrade.js";
import { dropRemoteRetired, moveRemoteLegacySudoPasswords, remoteVersionProbe } from "./remote-upgrade.js";

const dataDir = process.env.DATA_DIR || "./db/data";
const dbDir = path.resolve(dataDir);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const enableFileEncryption = process.env.DB_FILE_ENCRYPTION !== "false";
let sqlite: Database.Database;

function sqliteVersionProbe(database: Database.Database): VersionProbe {
  return {
    hasTable: (name) =>
      !!database
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        )
        .get(name),
    hasColumn: (table, column) =>
      (
        database.prepare(`PRAGMA table_info("${table}")`).all() as Array<{
          name: string;
        }>
      ).some((row) => row.name === column),
    setting: (key) => {
      try {
        const row = database
          .prepare("SELECT value FROM settings WHERE key = ?")
          .get(key) as { value?: string | null } | undefined;
        return row?.value ?? null;
      } catch {
        return null;
      }
    },
  };
}

async function initializeCompleteDatabase(): Promise<void> {
  const opened = await openSqliteFile(dbDir, enableFileEncryption);
  sqlite = opened.db;
  DatabaseSaveTrigger.enableDiskMode();
  databaseLogger.info("Initializing SQLite database", {
    operation: "db_init",
    path: opened.file,
    encrypted: enableFileEncryption,
    isNewDatabase: opened.isNew,
  });

  sqlite.exec("PRAGMA foreign_keys = ON");

  db = drizzle(sqlite, { schema });

  await assertNotPre29Database(
    (name) =>
      !!sqlite
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        )
        .get(name),
  );

  if (!opened.isNew) {
    const { copyBeforeUpgrade } =
      await import("../../upgrade/before-upgrade.js");
    await copyBeforeUpgrade({
      dataDir,
      file: opened.snapshot ?? opened.file,
      copyLiveFile: opened.snapshot ? undefined : (target) => { sqlite.prepare("VACUUM INTO ?").run(target); },
      probe: sqliteVersionProbe(sqlite),
    });
  }

  // A dev build of 26.11.2 made this cache table keyed by user alone. It
  // only holds what the next page load sends again, so it is rebuilt.
  const frameColumns = sqlite
    .prepare("PRAGMA table_info(frame_registrations)")
    .all() as Array<{ name: string }>;
  if (
    frameColumns.length > 0 &&
    !frameColumns.some((column) => column.name === "plugin_id")
  ) {
    sqlite.exec("DROP TABLE frame_registrations");
  }

  sqlite.exec(CREATE_TABLES);

  // Expired open tabs are dropped when the tab list is read, against the
  // terminal plugin's own session timeout.

  try {
    const result = sqlite
      .prepare("DELETE FROM sessions WHERE expires_at <= ?")
      .run(new Date().toISOString());
    if (result.changes > 0) {
      databaseLogger.info("Expired sessions cleaned up on startup", {
        operation: "db_init_session_cleanup",
        deletedSessions: result.changes,
      });
    }
  } catch (e) {
    databaseLogger.warn("Could not clear expired sessions on startup", {
      operation: "db_init_session_cleanup_failed",
      error: e,
    });
  }

  // 2.9.1 added this fix, so a 2.9.0 install has not run it yet. It reads the
  // column migrateSchema drops.
  if (columnNames(sqlite, "users").includes("oidc_identifier")) {
    const { runSsoLegacyIdentityMigration } =
      await import("../../upgrade/sso-legacy-identity-migration.js");
    await runSsoLegacyIdentityMigration();
  }

  migrateSchema(sqlite);
  vacuumIfFreelistBloated(sqlite);

  const { ensureRawSettingDefault } = rawSettings(sqlite);

  try {
    ensureRawSettingDefault("allow_registration", "true");
  } catch (e) {
    databaseLogger.warn("Could not initialize default settings", {
      operation: "db_init",
      error: e,
    });
  }

  try {
    ensureRawSettingDefault("allow_password_login", "true");
  } catch (e) {
    databaseLogger.warn("Could not initialize allow_password_login setting", {
      operation: "db_init",
      error: e,
    });
  }
}

async function initializeDatabase(): Promise<void> {
  const dialect = resolveDatabaseDialect();

  if (dialect !== "sqlite") {
    await initializeRemoteDatabase(dialect);
    return;
  }

  await initializeCompleteDatabase();

}

/**
 * Startup against Postgres or MySQL.
 *
 * Shorter than the SQLite path because most of what that one does has no
 * counterpart here: there is no file to decrypt, no in-memory copy to keep in
 * step with disk, and the schema comes from drizzle-kit migrations instead of
 * the inline DDL in sqlite-tables.ts.
 *
 * What does carry over is the settings cache. 27 call sites read settings
 * synchronously, which better-sqlite3 allows and no remote driver does, so the
 * table is loaded once here before anything asks for it.
 */
async function initializeRemoteDatabase(
  dialect: Exclude<DatabaseDialect, "sqlite">,
): Promise<void> {
  databaseLogger.info(`Connecting to ${dialect} database`, {
    operation: "db_init",
    dialect,
  });

  db = await connectRemoteDatabase(dialect);
  const remote = db as unknown as { execute: (query: SQL) => Promise<unknown> };
  await assertNotPre29Database(async (name) => {
    try {
      await remote.execute(sql`SELECT 1 FROM ${sql.identifier(name)} WHERE 1 = 0`);
      return true;
    } catch {
      return false;
    }
  });
  const { noteRemoteUpgrade } = await import("../../upgrade/before-upgrade.js");
  await noteRemoteUpgrade(dialect, remoteVersionProbe(remote));
  await moveRemoteLegacySudoPasswords(remote);
  try {
    await remote.execute(sql`SELECT oidc_identifier FROM users WHERE 1 = 0`);
    const { runSsoLegacyIdentityMigration } =
      await import("../../upgrade/sso-legacy-identity-migration.js");
    await runSsoLegacyIdentityMigration();
  } catch {
    // The column is gone: the move ran before it was dropped.
  }
  await runRemoteMigrations(dialect, db);
  await dropRemoteRetired(dialect, remote);

  // Imported here rather than at the top: factory.ts imports getDb from this
  // module, and a static import would close the cycle at module-load time.
  const { primeCurrentSettingsCache, startSettingsCacheRefresh } = await import(
    "../repositories/factory.js"
  );
  await primeCurrentSettingsCache();
  startSettingsCacheRefresh();

  // The SQLite bootstrap seeds system roles in sqlite-upgrade.ts; migrations for the
  // remote dialects never did, and route-level RBAC denies a user with no
  // usable role, so they are seeded (and backfilled) here.
  const { ensureSystemRoles } = await import("../../rbac/system-roles.js");
  await ensureSystemRoles();

  databaseLogger.info(`${dialect} database ready`, {
    operation: "db_init_complete",
    dialect,
  });
}

export { initializeDatabase };

/**
 * Closes SQLite and clears temp files. Run by the backend's shutdown after its
 * final save, never on a signal of its own: a second handler used to exit
 * while plugins were still stopping.
 */
export function closeDatabase(): void {

  try {
    if (sqlite) {
      sqlite.close();
    }
  } catch (error) {
    databaseLogger.warn("Error closing database connection", {
      operation: "db_close_error",
      error: getErrorMessage(error),
    });
  }

  try {
    const tempDir = path.join(dataDir, ".temp");
    if (fs.existsSync(tempDir)) {
      const files = fs.readdirSync(tempDir);
      for (const file of files) {
        try {
          fs.unlinkSync(path.join(tempDir, file));
        } catch {
          // expected - file cleanup best effort
        }
      }

      try {
        fs.rmdirSync(tempDir);
      } catch {
        // expected - dir cleanup best effort
      }
    }
  } catch {
    // expected - temp dir cleanup best effort
  }
}

process.on("exit", () => {
  if (sqlite) {
    try {
      sqlite.close();
    } catch {
      // expected - database may already be closed
    }
  }
});

let db: PortableDatabase;

export function getDb(): PortableDatabase {
  if (!db) {
    throw new Error(
      "Database not initialized. Ensure initializeDatabase() is called before accessing db.",
    );
  }
  return db;
}

export function getSqlite(): Database.Database {
  if (!sqlite) {
    const dialect = resolveDatabaseDialect();
    if (dialect !== "sqlite") {
      throw new Error(
        `No SQLite handle: DATABASE_DIALECT is "${dialect}". This caller needs a ` +
          `synchronous query, which only SQLite offers. Give it an async path instead.`,
      );
    }
    throw new Error(
      "SQLite not initialized. Ensure initializeDatabase() is called before accessing sqlite.",
    );
  }
  return sqlite;
}





export { DatabaseSaveTrigger };

