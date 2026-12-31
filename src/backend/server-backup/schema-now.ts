/**
 * Makes an empty database with every table this version has, for rows that
 * come from another type of database.
 */

import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { runRemoteMigrations } from "../database/db/migrate.js";
import type { DatabaseDialect } from "../database/db/dialect.js";
import type { PortableDatabase } from "../database/repositories/database-context.js";
import { CREATE_TABLES } from "../database/db/sqlite-tables.js";
import { migrateSchema } from "../database/db/sqlite-upgrade.js";
import { BUILT_IN_FEATURES } from "../features/list.js";
import { systemLogger } from "../logging/logger.js";
import {
  applyMigrationList,
  migrationsFromSource,
  readMigrations,
  type MigrationRunner,
} from "../plugins/migrations.js";
import { getErrorMessage } from "../utils/error-message.js";
import type { RemoteSession } from "./remote-session.js";

/** The steps that made the tables of features and plugins, noted after the rows. */
export type FeatureSteps = Array<{
  pluginId: string;
  id: string;
  checksum: string;
}>;

/** The tables of the built in features and of the plugins in pluginsDir. */
async function applyFeatureTables(
  dialect: DatabaseDialect,
  execute: MigrationRunner["execute"],
  pluginsDir: string | null,
): Promise<FeatureSteps> {
  const steps: FeatureSteps = [];
  const runner: MigrationRunner = {
    dialect,
    listApplied: async () => [],
    execute,
    record: async (pluginId, { id, checksum }) => {
      steps.push({ pluginId, id, checksum });
    },
  };
  for (const { manifest, migrations } of BUILT_IN_FEATURES) {
    if (!migrations) continue;
    await applyMigrationList(
      manifest.id,
      migrationsFromSource(migrations[runner.dialect]),
      runner,
      { bundled: true },
    );
  }
  if (!pluginsDir || !fs.existsSync(pluginsDir)) return steps;
  const builtIn = new Set(BUILT_IN_FEATURES.map(({ manifest }) => manifest.id));
  for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
    const { name } = entry;
    if (!entry.isDirectory() || !/^[a-z0-9][a-z0-9-]*$/.test(name)) continue;
    if (builtIn.has(name)) continue;
    try {
      await applyMigrationList(
        name,
        readMigrations(path.join(pluginsDir, name), runner.dialect),
        runner,
        { bundled: true },
      );
    } catch (error) {
      // One bad plugin does not stop a restore. Its rows are reported.
      systemLogger.warn(`Could not make the tables of plugin ${name}`, {
        operation: "server_restore_plugin_tables",
        error: getErrorMessage(error),
      });
    }
  }
  return steps;
}

export async function makeSqliteTables(
  db: Database.Database,
  pluginsDir: string | null,
): Promise<FeatureSteps> {
  db.exec(CREATE_TABLES);
  migrateSchema(db);
  return applyFeatureTables(
    "sqlite",
    async (statements) => {
      db.transaction(() => {
        for (const statement of statements) db.exec(statement);
      })();
    },
    pluginsDir,
  );
}

export async function makeRemoteTables(
  session: RemoteSession,
  db: PortableDatabase,
  pluginsDir: string | null,
): Promise<FeatureSteps> {
  await runRemoteMigrations(session.dialect, db);
  return applyFeatureTables(
    session.dialect,
    async (statements) => {
      for (const statement of statements) await session.query(statement);
    },
    pluginsDir,
  );
}
