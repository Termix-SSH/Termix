/**
 * Applies a plugin's migrations before it activates.
 *
 * A plugin ships plain SQL per dialect in migrations/<dialect>/NNNN_name.sql.
 * Not drizzle-kit: core's own SQLite schema is hand-written DDL and only the
 * client-server engines use drizzle migrations, so a plugin that used
 * drizzle-kit would still need a hand-rolled SQLite path. One runner for all
 * three keeps a plugin's tables identical everywhere.
 *
 * Failures are contained. An edited migration that already ran blocks that
 * plugin; a migration that throws marks it failed. Core keeps booting either
 * way, because one plugin's bad SQL is not a reason to take the server down.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pluginLogger } from "../logging/logger.js";
import type { DatabaseDialect } from "../database/db/dialect.js";
import { LEGACY_TABLE_OWNERS, tablePrefix } from "@termix-ssh/plugin-sdk/db";
import { checkPluginMigration } from "./sandbox/sql-guard.js";
import {
  collectOwnedIndexes,
  findUnownedTableWrites,
  splitStatements,
} from "@termix-ssh/plugin-sdk/ddl";

// The splitter is shared with createTestDb in the SDK, so tests apply a
// migration exactly the way this runner does.
export { LEGACY_TABLE_OWNERS, splitStatements };

const FILE_PATTERN = /^(\d{4})_([a-z0-9_]+)\.sql$/;

export interface PluginMigration {
  /** The file's stem, e.g. "0001_init". Stable across dialects. */
  id: string;
  sequence: number;
  file: string;
  sql: string;
  checksum: string;
}

/** Raised when an already-applied migration no longer matches its checksum. */
export class PluginMigrationChecksumError extends Error {
  readonly code = "EPLUGINMIGRATIONCHECKSUM";
  constructor(pluginId: string, migrationId: string) {
    super(
      `Plugin "${pluginId}" migration "${migrationId}" has changed since it was applied. ` +
        `An applied migration is immutable: add a new one instead of editing this file.`,
    );
    this.name = "PluginMigrationChecksumError";
  }
}

export function checksum(contents: string): string {
  // Normalised so a line-ending change between platforms is not a mismatch.
  const normalised = contents.replace(/\r\n/g, "\n").trimEnd();
  return crypto.createHash("sha256").update(normalised).digest("hex");
}

function migrationsDir(pluginDir: string, dialect: DatabaseDialect): string {
  return path.join(pluginDir, "migrations", dialect);
}

/** Reads the migrations a plugin ships for one dialect, in sequence order. */
export function readMigrations(
  pluginDir: string,
  dialect: DatabaseDialect,
): PluginMigration[] {
  const dir = migrationsDir(pluginDir, dialect);
  if (!fs.existsSync(dir)) return [];
  // A symlinked folder or file could feed in SQL from anywhere on disk.
  const realRoot = fs.realpathSync(pluginDir);
  const inside = (target: string) => {
    const relative = path.relative(realRoot, fs.realpathSync(target));
    return !relative.startsWith("..") && !path.isAbsolute(relative);
  };
  if (!inside(dir)) {
    throw new Error("The migrations folder resolves outside the plugin");
  }

  const migrations: PluginMigration[] = [];
  for (const file of fs.readdirSync(dir).sort()) {
    const match = FILE_PATTERN.exec(file);
    if (!match) {
      if (file.endsWith(".sql")) {
        throw new Error(
          `Migration "${file}" must be named NNNN_name.sql, lower snake_case`,
        );
      }
      continue;
    }
    if (!inside(path.join(dir, file))) {
      throw new Error(`Migration "${file}" resolves outside the plugin`);
    }
    const contents = fs.readFileSync(path.join(dir, file), "utf8");
    migrations.push({
      id: file.replace(/\.sql$/, ""),
      sequence: Number(match[1]),
      file,
      sql: contents,
      checksum: checksum(contents),
    });
  }

  migrations.sort((a, b) => a.sequence - b.sequence);
  return migrations;
}

/**
 * Checks that every table a migration writes to belongs to this plugin.
 *
 * A plugin owns the p_<id>_ namespace and nothing else. Enforced here as well
 * as in the CLI, because a plugin installed from a tarball never ran the CLI.
 * A legacy core table is allowed only for the official plugin that adopts
 * it, bundled or signed by a trusted key: an unsigned plugin with the same id
 * gets no exemption.
 */
export function assertOwnedTables(
  pluginId: string,
  sql: string,
  options: { bundled?: boolean; ownedIndexes?: ReadonlySet<string> } = {},
): void {
  const legacy = new Set(
    options.bundled
      ? Object.entries(LEGACY_TABLE_OWNERS)
          .filter(([, owner]) => owner === pluginId)
          .map(([table]) => table)
      : [],
  );
  const problems = findUnownedTableWrites(
    pluginId,
    sql,
    legacy,
    options.ownedIndexes,
  ).map((problem) => {
    // Name the owner when the table is another plugin's legacy table.
    const table = /writes to "([^"]+)"/.exec(problem)?.[1];
    const owner = table ? LEGACY_TABLE_OWNERS[table] : undefined;
    return owner && owner !== pluginId
      ? `may not touch "${table}": it belongs to the "${owner}" plugin`
      : problem;
  });
  if (problems.length > 0) {
    throw new Error(
      `Plugin "${pluginId}" migration refused: ${problems.join("; ")}`,
    );
  }
}

/**
 * Checks a plugin's migration statement by statement, as its database reads
 * it. Everything it writes or fills a table from is the plugin's own, and no
 * table of it shows rows of another one. The last also holds for migrations
 * that ran before this was checked.
 */
function assertOwnStatements(
  pluginId: string,
  migration: PluginMigration,
  dialect: DatabaseDialect,
  applied: boolean,
  ownedIndexes: ReadonlySet<string>,
): void {
  const prefix = tablePrefix(pluginId);
  const own = { has: (name: string) => name.startsWith(prefix) };
  for (const statement of splitStatements(migration.sql)) {
    const verdict = checkPluginMigration(statement, own, dialect, applied);
    if (!verdict.ok) {
      throw new Error(
        `Plugin "${pluginId}" migration ${migration.id} refused: ${verdict.reason}`,
      );
    }
    if (!applied) assertOwnedTables(pluginId, verdict.plain, { ownedIndexes });
  }
}

interface AppliedMigration {
  migrationId: string;
  checksum: string;
}

export interface MigrationRunner {
  dialect: DatabaseDialect;
  listApplied: (pluginId: string) => Promise<AppliedMigration[]>;
  execute: (statements: string[]) => Promise<void>;
  record: (pluginId: string, migration: PluginMigration) => Promise<void>;
}

export interface AtomicMigrationRunner {
  dialect: "sqlite" | "postgres";
  apply: (
    pluginId: string,
    prepare: (
      applied: AppliedMigration[],
    ) => (PluginMigration & { statements: string[] })[],
  ) => Promise<string[]>;
}

/**
 * Brings one plugin's tables up to date.
 *
 * Returns the ids applied, so a caller can log what changed. Throws on a
 * checksum mismatch or a failing statement; the loader turns either into a
 * failed plugin without disturbing the rest of the server.
 */
export async function applyPluginMigrations(
  pluginId: string,
  pluginDir: string,
  runner: MigrationRunner | AtomicMigrationRunner,
  options: { bundled?: boolean } = {},
): Promise<string[]> {
  return applyMigrationList(
    pluginId,
    readMigrations(pluginDir, runner.dialect),
    runner,
    options,
  );
}

/** Builds migrations from SQL held in code, the way readMigrations would. */
export function migrationsFromSource(
  entries: ReadonlyArray<{ id: string; sql: string }>,
): PluginMigration[] {
  return entries
    .map((entry) => {
      const match = FILE_PATTERN.exec(`${entry.id}.sql`);
      if (!match) throw new Error(`Bad migration id "${entry.id}"`);
      return {
        id: entry.id,
        sequence: Number(match[1]),
        file: `${entry.id}.sql`,
        sql: entry.sql,
        checksum: checksum(entry.sql),
      };
    })
    .sort((a, b) => a.sequence - b.sequence);
}

/** Applies a list of migrations, recording each the same way. */
export async function applyMigrationList(
  pluginId: string,
  migrations: PluginMigration[],
  runner: MigrationRunner | AtomicMigrationRunner,
  options: { bundled?: boolean } = {},
): Promise<string[]> {
  if (migrations.length === 0) return [];

  const prepare = (rows: AppliedMigration[]) => {
    const applied = new Map(rows.map((row) => [row.migrationId, row.checksum]));
    const pending = migrations.filter((migration) => {
      const previous = applied.get(migration.id);
      if (previous === undefined) return true;
      if (previous !== migration.checksum)
        throw new PluginMigrationChecksumError(pluginId, migration.id);
      return false;
    });
    const ownedIndexes = collectOwnedIndexes(
      pluginId,
      migrations.map((m) => m.sql),
    );
    if (!options.bundled) {
      for (const migration of migrations) {
        assertOwnStatements(
          pluginId,
          migration,
          runner.dialect,
          applied.has(migration.id),
          ownedIndexes,
        );
      }
    }
    if (!pending.length) return [];
    return pending.map((migration) => {
      assertOwnedTables(pluginId, migration.sql, { ...options, ownedIndexes });
      return { ...migration, statements: splitStatements(migration.sql) };
    });
  };

  let ids: string[];
  if ("apply" in runner) {
    ids = await runner.apply(pluginId, prepare);
  } else {
    const pending = prepare(await runner.listApplied(pluginId));
    for (const migration of pending) {
      await runner.execute(migration.statements);
      await runner.record(pluginId, migration);
    }
    ids = pending.map((m) => m.id);
  }
  if (ids.length) {
    pluginLogger.info(
      `Applied ${ids.length} migration(s) for plugin ${pluginId}: ${ids.join(", ")}`,
      { operation: "plugin_migrate" },
    );
  }
  return ids;
}
