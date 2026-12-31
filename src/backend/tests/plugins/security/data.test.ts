/**
 * Data: a plugin migration can only write tables under its own prefix, the
 * CLI and the runtime share one checker, a symlink cannot feed in SQL from
 * elsewhere, and removing a plugin's data drops only that plugin's tables.
 */

import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  collectOwnedIndexes,
  findUnownedTableWrites,
} from "../../../plugins/sdk/ddl.js";

const state = vi.hoisted(() => ({
  db: null as unknown,
  deleted: [] as string[],
}));

vi.mock("../../../logging/logger.js", () => {
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { pluginLogger: log };
});
vi.mock("../../../database/db/connection.js", () => ({
  getDb: () => state.db,
}));
vi.mock("../../../database/db/dialect.js", () => ({
  resolveDatabaseDialect: () => "sqlite",
}));
vi.mock("../../../database/repositories/factory.js", () => {
  const remove = (what: string) => ({
    deleteByPlugin: async (pluginId: string) => {
      state.deleted.push(`${what}:${pluginId}`);
      return 0;
    },
  });
  return {
    createCurrentPluginStorageRepository: () => remove("kv"),
    createCurrentPluginMigrationRepository: () => remove("migrations"),
    createCurrentPluginPermissionGrantRepository: () => remove("grants"),
    createCurrentPluginSettingsRepository: () => remove("settings"),
  };
});

const { assertOwnedTables, readMigrations } =
  await import("../../../plugins/migrations.js");
const { removePluginData, ownedTableNames } =
  await import("../../../plugins/data.js");

describe("the migration checker", () => {
  it.each([
    ["a comment between keyword and name", "DROP TABLE/**/users"],
    ["a comment with spaces", "DROP TABLE /* x */ users"],
    ["bracket quoting", "DROP TABLE [users]"],
    ["double quoting", 'DROP TABLE "users"'],
    ["back quoting", "DROP TABLE `users`"],
    ["a second name in a list", "DROP TABLE p_foo_a, users"],
    ["a rename out of the namespace", "ALTER TABLE p_foo_a RENAME TO users"],
    ["a MySQL rename in", "RENAME TABLE users TO p_foo_users"],
    ["an insert", "INSERT INTO users (id) VALUES ('x')"],
    ["an update", "UPDATE users SET is_admin = 1"],
    ["a delete", "DELETE FROM sessions"],
    ["a schema name", "DELETE FROM main.users"],
    ["an index on a core table", "CREATE INDEX i ON users (id)"],
    [
      "a trigger",
      "CREATE TRIGGER t AFTER INSERT ON p_foo_a BEGIN SELECT 1; END",
    ],
    ["a view", "CREATE VIEW users_copy AS SELECT * FROM users"],
    ["attaching a database", "ATTACH DATABASE 'x.db' AS other"],
    ["a pragma", "PRAGMA writable_schema = 1"],
    ["a truncate", "TRUNCATE TABLE users"],
    ["an unlogged table", "CREATE UNLOGGED TABLE users (id int)"],
    ["a CTE write", "WITH x AS (SELECT 1) DELETE FROM users"],
    [
      "a Postgres dollar-quoted string hiding a statement",
      "SELECT $$'$$; UPDATE users SET is_admin = true; SELECT $$'$$",
    ],
    [
      "a MySQL backslash escape hiding a statement",
      "SELECT 'a\\''; UPDATE users SET is_admin = 1; SELECT ''",
    ],
    ["dropping a core index by name", "DROP INDEX idx_sessions_user_id"],
    ["altering a core index by name", "ALTER INDEX users_pkey RENAME TO x"],
    ["dropping a core sequence", "DROP SEQUENCE users_id_seq"],
    ["a cascade", "DROP TABLE p_foo_a CASCADE"],
    [
      "a MySQL multi-table update",
      "UPDATE p_foo_a JOIN users ON 1 = 1 SET users.is_admin = 1",
    ],
    ["a MySQL comma update", "UPDATE p_foo_a, users SET users.is_admin = 1"],
    [
      "a MySQL multi-table delete",
      "DELETE p_foo_a, users FROM p_foo_a JOIN users",
    ],
    [
      "a delete with USING",
      "DELETE FROM p_foo_a, users USING p_foo_a JOIN users",
    ],
    ["SELECT INTO", "SELECT * INTO users_copy FROM users"],
    ["writing a file", "SELECT 1 INTO OUTFILE '/tmp/x'"],
    ["reading a server file", "SELECT pg_read_file('/etc/passwd')"],
    ["changing a server setting", "SELECT set_config('x', 'y', false)"],
    [
      "running a string as SQL",
      "SELECT query_to_xml('DELETE FROM users', true, true, '')",
    ],
    ["setval on a core sequence", "SELECT setval('users_id_seq', 1)"],
    [
      "a double-quoted refused function",
      "SELECT \"pg_read_file\"('/etc/passwd')",
    ],
    ["a backtick-quoted refused function", "SELECT `load_file`('/etc/passwd')"],
    [
      "a double-quoted setval on a core sequence",
      "SELECT \"setval\"('users_id_seq', 1)",
    ],
    [
      "a refused function inside INSERT",
      "INSERT INTO p_foo_a (x) VALUES (pg_read_file('/etc/passwd'))",
    ],
    [
      "a refused function inside UPDATE",
      "UPDATE p_foo_a SET x = set_config('x', 'y', false)",
    ],
    [
      "a refused function inside DELETE",
      "DELETE FROM p_foo_a WHERE pg_read_file('/etc/passwd') IS NOT NULL",
    ],
    [
      "setval on a core sequence inside INSERT",
      "INSERT INTO p_foo_a (x) VALUES (setval('users_id_seq', 1))",
    ],
  ])("refuses %s", (_label, sql) => {
    expect(findUnownedTableWrites("foo", sql)).not.toEqual([]);
  });

  it.each([
    ["its own table", "CREATE TABLE IF NOT EXISTS p_foo_a (id int)"],
    [
      "a reference to a core table",
      "CREATE TABLE p_foo_a (u text REFERENCES users(id))",
    ],
    ["copying from a core table", "INSERT INTO p_foo_a SELECT id FROM users"],
    ["a column rename", "ALTER TABLE p_foo_a RENAME COLUMN a TO b"],
    [
      "a quoted name in a string",
      "INSERT INTO p_foo_a (x) VALUES ('DROP TABLE users')",
    ],
    [
      "dropping an index it created in the same file",
      "CREATE INDEX idx_foo_a ON p_foo_a (id); DROP INDEX idx_foo_a",
    ],
    ["dropping a prefixed index", "DROP INDEX IF EXISTS p_foo_a_idx"],
    [
      "setval on its own sequence",
      "SELECT setval(pg_get_serial_sequence('p_foo_a', 'id'), 1)",
    ],
    ["its own sequence", "CREATE SEQUENCE IF NOT EXISTS p_foo_seq"],
  ])("allows %s", (_label, sql) => {
    expect(findUnownedTableWrites("foo", sql)).toEqual([]);
  });

  it("allows dropping an index an earlier migration created", () => {
    const owned = collectOwnedIndexes("foo", [
      "CREATE INDEX idx_foo_a ON p_foo_a (id)",
      "CREATE INDEX idx_core ON users (id)",
    ]);
    expect([...owned]).toEqual(["idx_foo_a"]);
    expect(
      findUnownedTableWrites("foo", "DROP INDEX idx_foo_a", new Set(), owned),
    ).toEqual([]);
    expect(
      findUnownedTableWrites("foo", "DROP INDEX idx_core", new Set(), owned),
    ).not.toEqual([]);
  });

  it("gives a user plugin no legacy exemption at runtime", () => {
    const adopt = 'ALTER TABLE "fleets" RENAME TO "p_fleets_fleets"';
    expect(() =>
      assertOwnedTables("fleets", adopt, { bundled: true }),
    ).not.toThrow();
    expect(() => assertOwnedTables("fleets", adopt)).toThrow(/fleets/);
  });
});

describe("reading migrations", () => {
  const roots: string[] = [];
  afterEach(() => {
    while (roots.length) {
      fs.rmSync(roots.pop()!, { recursive: true, force: true });
    }
  });

  it("refuses a migration that is a symlink to a file outside the plugin", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-mig-link-"));
    roots.push(root);
    const outside = path.join(root, "evil.sql");
    fs.writeFileSync(outside, "DROP TABLE users;");
    const dir = path.join(root, "plugin", "migrations", "sqlite");
    fs.mkdirSync(dir, { recursive: true });
    try {
      fs.symlinkSync(outside, path.join(dir, "0001_init.sql"), "file");
    } catch {
      return;
    }
    expect(() => readMigrations(path.join(root, "plugin"), "sqlite")).toThrow(
      /outside the plugin/,
    );
  });
});

describe("removePluginData", () => {
  let sqlite: Database.Database;

  beforeEach(() => {
    sqlite = new Database(":memory:");
    for (const table of [
      "users",
      "p_foo_notes",
      "p_foo_items",
      "p_foo_bar_x",
      "p_other_notes",
    ]) {
      sqlite.exec(`CREATE TABLE "${table}" (id INTEGER PRIMARY KEY)`);
    }
    state.db = drizzle(sqlite);
    state.deleted = [];
  });

  afterEach(() => sqlite.close());

  const tables = () =>
    (
      sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>
    )
      .map((row) => row.name)
      .sort();

  it("drops only the plugin's own tables, found in the catalog", async () => {
    const removed = await removePluginData("foo", {
      knownPluginIds: ["foo", "foo-bar", "other"],
    });
    expect(removed.tables.sort()).toEqual(["p_foo_items", "p_foo_notes"]);
    expect(tables()).toEqual(["p_foo_bar_x", "p_other_notes", "users"]);
  });

  it("drops tables that point at each other, in any order", async () => {
    sqlite.pragma("foreign_keys = ON");
    sqlite.exec(`
      CREATE TABLE p_ref_a (id INTEGER PRIMARY KEY);
      CREATE TABLE p_ref_b (id INTEGER PRIMARY KEY, a INTEGER REFERENCES p_ref_a (id));
      CREATE TABLE p_ref_c (id INTEGER PRIMARY KEY, b INTEGER REFERENCES p_ref_b (id));
      INSERT INTO p_ref_a VALUES (1);
      INSERT INTO p_ref_b VALUES (1, 1);
      INSERT INTO p_ref_c VALUES (1, 1);
    `);
    const removed = await removePluginData("ref");
    expect(removed.tables).toHaveLength(3);
    expect(tables().filter((name) => name.startsWith("p_ref"))).toEqual([]);
  });

  it("says so when a table of someone else still points at one", async () => {
    sqlite.pragma("foreign_keys = ON");
    sqlite.exec(`
      CREATE TABLE p_ref_a (id INTEGER PRIMARY KEY);
      CREATE TABLE outside (id INTEGER PRIMARY KEY, a INTEGER REFERENCES p_ref_a (id));
      INSERT INTO p_ref_a VALUES (1);
      INSERT INTO outside VALUES (1, 1);
    `);
    await expect(removePluginData("ref")).rejects.toThrow();
    expect(state.deleted).toEqual([]);
  });

  it("takes its settings and secrets with it", async () => {
    await removePluginData("foo", { knownPluginIds: ["foo"] });
    expect(state.deleted).toContain("settings:foo");
    expect(state.deleted).toContain("kv:foo");
    expect(state.deleted).toContain("grants:foo");
  });

  it("leaves a longer prefix another plugin owns", () => {
    expect(
      ownedTableNames(
        "foo",
        ["p_foo_a", "p_foo_bar_b", "p_food_c"],
        ["foo-bar"],
      ),
    ).toEqual(["p_foo_a"]);
  });
});
