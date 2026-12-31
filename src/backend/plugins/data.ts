/**
 * The live database side of plugin-owned data.
 *
 * Holds the table definitions each plugin has registered, builds the runner
 * that applies its migrations against the real database, and drops everything
 * again on uninstall. The pure logic lives in migrations.ts so it can be
 * tested without a database; this file is the part that needs one.
 */

import { sql } from "drizzle-orm";
import { pluginLogger } from "../logging/logger.js";
import {
  resolveDatabaseDialect,
  type DatabaseDialect,
} from "../database/db/dialect.js";
import {
  type PluginTableDefinition,
  prefixedTableName,
  tablePrefix,
} from "@termix-ssh/plugin-sdk/db";
import { buildTable } from "./table-builder.js";
import {
  applyMigrationList,
  applyPluginMigrations,
  readMigrations,
  type PluginMigration,
  type MigrationRunner,
  type AtomicMigrationRunner,
} from "./migrations.js";
import { getErrorMessage } from "../utils/error-message.js";

/** Definitions registered by a plugin, in the order it declared them. */
const registered = new Map<string, PluginTableDefinition[]>();
/** Built table objects, keyed by plugin id then definition name. */
const built = new Map<string, Map<string, unknown>>();

export function registerTable(
  pluginId: string,
  definition: PluginTableDefinition,
): unknown {
  const definitions = registered.get(pluginId) ?? [];
  const index = definitions.findIndex(
    (entry) => entry.name === definition.name,
  );
  if (index >= 0) {
    // Re-registering on re-activation is normal. The same definition keeps
    // its table object; a changed one (an updated plugin) is rebuilt.
    if (JSON.stringify(definitions[index]) === JSON.stringify(definition)) {
      return getTable(pluginId, definition.name);
    }
    definitions[index] = definition;
  } else {
    definitions.push(definition);
  }
  registered.set(pluginId, definitions);

  const table = buildTable(pluginId, definition);
  const tables = built.get(pluginId) ?? new Map<string, unknown>();
  tables.set(definition.name, table);
  built.set(pluginId, tables);

  return table;
}

function getTable(pluginId: string, name: string): unknown {
  return built.get(pluginId)?.get(name);
}

function listTables(pluginId: string): PluginTableDefinition[] {
  return [...(registered.get(pluginId) ?? [])];
}

/** Every registered definition, with the plugin that owns it. */
export function listAllTables(): Array<{
  pluginId: string;
  definition: PluginTableDefinition;
}> {
  return [...registered.entries()].flatMap(([pluginId, definitions]) =>
    definitions.map((definition) => ({ pluginId, definition })),
  );
}

/** Forgets a plugin's definitions. Used by the tests and by uninstall. */
function forgetTables(pluginId: string): void {
  registered.delete(pluginId);
  built.delete(pluginId);
}

export function resetPluginData(): void {
  registered.clear();
  built.clear();
}

/**
 * Postgres runs DDL inside a transaction, so one migration file applies
 * whole or not at all. Through drizzle's transaction because a pool would
 * spread a raw BEGIN and the statements over different connections.
 */
async function executeInTransaction(statements: string[]): Promise<void> {
  const { getDb } = await import("../database/db/connection.js");
  const db = getDb() as unknown as {
    transaction: (
      fn: (tx: {
        execute: (query: unknown) => Promise<unknown>;
      }) => Promise<void>,
    ) => Promise<void>;
  };
  await db.transaction(async (tx) => {
    for (const statement of statements) {
      await tx.execute(sql.raw(statement));
    }
  });
}

/**
 * MySQL error numbers that mean a statement's change is already there: a
 * table, column or index that exists, or an index already gone. MySQL cannot
 * roll back DDL, so a migration that failed partway is retried from the top
 * and these let it skip the part that already ran.
 */
const ALREADY_DONE_ERRNOS = new Set([1050, 1060, 1061, 1091]);

export function mysqlErrno(error: unknown): number | undefined {
  for (let e = error; e && typeof e === "object";) {
    const errno = (e as { errno?: unknown }).errno;
    if (typeof errno === "number") return errno;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

export async function executeNamingFailure(
  statements: string[],
): Promise<void> {
  const { runStatement } = await import("../crypto/migration/raw-rows.js");
  for (const [index, statement] of statements.entries()) {
    try {
      await runStatement(sql.raw(statement));
    } catch (error) {
      const errno = mysqlErrno(error);
      if (errno !== undefined && ALREADY_DONE_ERRNOS.has(errno)) {
        pluginLogger.warn(
          `Skipped a migration statement that already ran (MySQL error ${errno})`,
          { operation: "plugin_migrate" },
        );
        continue;
      }
      const message = getErrorMessage(error);
      throw new Error(
        `statement ${index + 1} of ${statements.length} failed (earlier ones are already applied on MySQL): ${message}`,
      );
    }
  }
}

/**
 * Builds the runner that applies migrations against the live database.
 *
 * SQLite and Postgres apply each migration file atomically. MySQL commits
 * implicitly on DDL, so there a failed file can leave earlier statements
 * applied; the error names the statement so it can be fixed by hand.
 */
async function createMigrationRunner(
  dialect: DatabaseDialect = resolveDatabaseDialect(),
): Promise<MigrationRunner | AtomicMigrationRunner> {
  const { createCurrentPluginMigrationRepository } =
    await import("../database/repositories/factory.js");
  const repository = createCurrentPluginMigrationRepository();

  if (dialect === "sqlite") {
    return {
      dialect,
      apply: (id, prepare) => repository.applySqliteMigrations(id, prepare),
    };
  }

  return {
    dialect,
    listApplied: async (pluginId) => {
      const rows = await repository.listByPlugin(pluginId);
      return rows.map((row) => ({
        migrationId: row.migrationId,
        checksum: row.checksum,
      }));
    },
    execute:
      dialect === "postgres" ? executeInTransaction : executeNamingFailure,
    record: async (pluginId, migration) => {
      await repository.record(pluginId, migration.id, migration.checksum);
    },
  };
}

/**
 * Applies a plugin's migrations. Throws so the loader can fail the plugin.
 *
 * Returns early when the plugin ships none, before anything asks for a
 * database handle: most plugins own no tables, and activating one should not
 * require a connection it never uses.
 */
export async function migratePlugin(
  pluginId: string,
  pluginDir: string,
  options: { bundled?: boolean; dialect?: DatabaseDialect } = {},
): Promise<string[]> {
  const dialect = options.dialect ?? resolveDatabaseDialect();
  if (readMigrations(pluginDir, dialect).length === 0) return [];

  const runner = await createMigrationRunner(dialect);
  return applyPluginMigrations(pluginId, pluginDir, runner, {
    bundled: options.bundled,
  });
}

/** Applies migrations held in code, for a feature built into core. */
export async function migrateFromSource(
  pluginId: string,
  migrations: PluginMigration[],
  options: { dialect?: DatabaseDialect } = {},
): Promise<string[]> {
  if (migrations.length === 0) return [];
  const runner = await createMigrationRunner(
    options.dialect ?? resolveDatabaseDialect(),
  );
  return applyMigrationList(pluginId, migrations, runner, { bundled: true });
}

/**
 * Removes everything a plugin owns.
 *
 * Tables are found in the database's own catalog by the plugin's prefix, not
 * from what it registered this boot, so a plugin that never activated since
 * the restart still loses its tables. A longer prefix that belongs to another
 * known plugin is left alone. Disabling a plugin never calls this: data
 * outlives being turned off, and only an explicit uninstall throws it away.
 * Role permissions stay, so a role keeps them if the plugin comes back.
 */
export async function removePluginData(
  pluginId: string,
  options: { knownPluginIds?: string[]; dialect?: DatabaseDialect } = {},
): Promise<{ tables: string[]; kvKeys: number; migrations: number }> {
  const dialect = options.dialect ?? resolveDatabaseDialect();
  const tables = ownedTableNames(
    pluginId,
    await listDatabaseTables(dialect),
    options.knownPluginIds ?? [],
  );

  // Registered order reversed first, so a referencing table goes before the
  // one it points at; anything else after.
  const registeredOrder = listTables(pluginId)
    .map((definition) => prefixedTableName(pluginId, definition.name))
    .reverse();
  const ordered = [
    ...registeredOrder.filter((table) => tables.includes(table)),
    ...tables.filter((table) => !registeredOrder.includes(table)),
  ];

  await dropTables(dialect, ordered);

  const {
    createCurrentPluginStorageRepository,
    createCurrentPluginMigrationRepository,
    createCurrentPluginPermissionGrantRepository,
    createCurrentPluginSettingsRepository,
  } = await import("../database/repositories/factory.js");

  const kvKeys =
    await createCurrentPluginStorageRepository().deleteByPlugin(pluginId);
  const migrations =
    await createCurrentPluginMigrationRepository().deleteByPlugin(pluginId);
  await createCurrentPluginPermissionGrantRepository().deleteByPlugin(pluginId);
  // Settings and the plugin's encrypted secrets go with it.
  await createCurrentPluginSettingsRepository().deleteByPlugin(pluginId);

  forgetTables(pluginId);

  pluginLogger.info(
    `Removed data for plugin ${pluginId}: ${ordered.length} table(s), ${kvKeys} kv key(s)`,
    { operation: "plugin_remove_data" },
  );

  return { tables: ordered, kvKeys, migrations };
}

/**
 * Drops the tables, going over what is left again as long as one more goes:
 * a table another one points at can't be dropped before that one, and a
 * plugin that did not run since the restart never said which that is.
 */
async function dropTables(
  dialect: DatabaseDialect,
  tables: string[],
): Promise<void> {
  const { runStatement } = await import("../crypto/migration/raw-rows.js");
  let left = tables;
  while (left.length > 0) {
    const failed: string[] = [];
    let lastError: unknown;
    for (const table of left) {
      try {
        await runStatement(
          sql.raw(`DROP TABLE IF EXISTS ${quoteName(dialect, table)};`),
        );
      } catch (error) {
        failed.push(table);
        lastError = error;
      }
    }
    if (failed.length === left.length) throw lastError;
    left = failed;
  }
}

/** The plugin's tables in the live database, with how many rows each holds. */
export async function describePluginTables(
  pluginId: string,
  options: { knownPluginIds?: string[]; dialect?: DatabaseDialect } = {},
): Promise<Array<{ name: string; rows: number | null }>> {
  const dialect = options.dialect ?? resolveDatabaseDialect();
  const tables = ownedTableNames(
    pluginId,
    await listDatabaseTables(dialect),
    options.knownPluginIds ?? [],
  ).sort();

  const { selectRows } = await import("../crypto/migration/raw-rows.js");
  const result: Array<{ name: string; rows: number | null }> = [];
  for (const table of tables) {
    try {
      const [row] = await selectRows<Record<string, unknown>>(
        sql.raw(`SELECT COUNT(*) AS count FROM ${quoteName(dialect, table)}`),
      );
      result.push({ name: table, rows: Number(row?.count ?? row?.COUNT ?? 0) });
    } catch {
      result.push({ name: table, rows: null });
    }
  }
  return result;
}

/**
 * The tables in `all` that belong to this plugin: its prefix, minus any that
 * sit under a longer prefix another plugin owns.
 */
export function ownedTableNames(
  pluginId: string,
  all: string[],
  knownPluginIds: string[],
): string[] {
  const prefix = tablePrefix(pluginId);
  const longer = knownPluginIds
    .filter((id) => id !== pluginId)
    .map((id) => tablePrefix(id))
    .filter((other) => other.startsWith(prefix));
  return all.filter(
    (table) =>
      table.startsWith(prefix) &&
      !longer.some((other) => table.startsWith(other)),
  );
}

function quoteName(dialect: DatabaseDialect, table: string): string {
  return dialect === "mysql" ? `\`${table}\`` : `"${table}"`;
}

async function listDatabaseTables(dialect: DatabaseDialect): Promise<string[]> {
  const { getDb } = await import("../database/db/connection.js");
  const db = getDb() as unknown as {
    all?: (query: unknown) => Promise<Array<Record<string, unknown>>>;
    execute?: (query: unknown) => Promise<unknown>;
  };
  if (dialect === "sqlite") {
    const rows = await db.all!(
      sql`SELECT name FROM sqlite_master WHERE type = 'table'`,
    );
    return rows.map((row) => String(row.name));
  }
  const query =
    dialect === "postgres"
      ? sql`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = current_schema()`
      : sql`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()`;
  const result = await db.execute!(query);
  // node-postgres answers { rows }, mysql2 answers [rows, fields].
  const rows = (
    Array.isArray(result) ? result[0] : (result as { rows?: unknown[] }).rows
  ) as Array<Record<string, unknown>>;
  return rows.map((row) => String(row.name ?? row.NAME));
}
