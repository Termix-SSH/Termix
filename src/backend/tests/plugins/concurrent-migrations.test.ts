import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import type { SQL } from "drizzle-orm";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as schema from "../../database/db/schema.js";
import { PluginMigrationRepository } from "../../database/repositories/plugin-migration-repository.js";
import { migratePlugin } from "../../plugins/data.js";

let sqlite: Database.Database;
let dir: string;
const db = () => drizzle(sqlite, { schema });
const saved = vi.fn(() => {
  expect(sqlite.inTransaction).toBe(false);
});
vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentPluginMigrationRepository: () =>
    new PluginMigrationRepository({ dialect: "sqlite", drizzle: db() }, saved),
}));
vi.mock("../../utils/crypto-migration/raw-rows.js", () => ({
  runStatement: async (query: SQL) => {
    db().run(query);
  },
}));
vi.mock("../../utils/logger.js", () => ({
  pluginLogger: { info: vi.fn() },
}));

beforeEach(() => {
  sqlite = new Database(":memory:");
  sqlite.exec(
    "CREATE TABLE plugin_migrations (id INTEGER PRIMARY KEY, plugin_id TEXT, migration_id TEXT, checksum TEXT, applied_at TEXT, UNIQUE(plugin_id,migration_id))",
  );
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-concurrent-migrations-"));
  saved.mockClear();
});
afterEach(() => {
  sqlite.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function write(plugin: string, sql: string) {
  const root = path.join(dir, plugin);
  const migrations = path.join(root, "migrations", "sqlite");
  fs.mkdirSync(migrations, { recursive: true });
  fs.writeFileSync(path.join(migrations, "0001_init.sql"), sql);
  return root;
}

it("applies concurrent activations on one connection and saves after commit", async () => {
  const a = write("alpha", "CREATE TABLE p_alpha_notes (id INTEGER);");
  const b = write("beta", "CREATE TABLE p_beta_notes (id INTEGER);");
  const results = await Promise.all([
    migratePlugin("alpha", a, { dialect: "sqlite" }),
    migratePlugin("beta", b, { dialect: "sqlite" }),
    migratePlugin("alpha", a, { dialect: "sqlite" }),
  ]);
  expect(results.flat()).toEqual(["0001_init", "0001_init"]);
  expect(db().select().from(schema.pluginMigrations).all()).toHaveLength(2);
  expect(saved).toHaveBeenCalledTimes(2);
});

it("rolls back table creation and leaves no migration record on failure", async () => {
  const root = write(
    "alpha",
    "CREATE TABLE p_alpha_notes (id INTEGER);\nINSERT INTO p_alpha_notes (missing) VALUES (1);",
  );
  await expect(
    migratePlugin("alpha", root, { dialect: "sqlite" }),
  ).rejects.toThrow();
  expect(
    sqlite
      .prepare("SELECT name FROM sqlite_master WHERE name = 'p_alpha_notes'")
      .get(),
  ).toBeUndefined();
  expect(db().select().from(schema.pluginMigrations).all()).toHaveLength(0);
  expect(saved).not.toHaveBeenCalled();
});
