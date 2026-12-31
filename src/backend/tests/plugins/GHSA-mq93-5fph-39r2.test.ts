/**
 * A plugin's migrations only touch and read the plugin's own tables, read the
 * way each database reads them.
 */
import { describe, expect, it, vi } from "vitest";
import type { DatabaseDialect } from "../../database/db/dialect.js";
import {
  applyMigrationList,
  type MigrationRunner,
} from "../../plugins/migrations.js";

vi.mock("../../logging/logger.js", () => ({
  pluginLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const all = ["sqlite", "postgres", "mysql"] as const;

async function apply(
  sql: string,
  dialect: DatabaseDialect,
  options: { bundled?: boolean; applied?: boolean } = {},
) {
  const execute = vi.fn(async () => {});
  const runner: MigrationRunner = {
    dialect,
    listApplied: async () =>
      options.applied ? [{ migrationId: "0001_init", checksum: "c" }] : [],
    execute,
    record: async () => {},
  };
  const migration = { id: "0001_init", sequence: 1, checksum: "c", sql };
  const result = await applyMigrationList(
    "demo",
    [migration as never],
    runner,
    { bundled: options.bundled },
  ).catch((error: Error) => error.message);
  return { result, ran: execute.mock.calls.length > 0 };
}

describe("GHSA-mq93-5fph-39r2", () => {
  it.each([
    "CREATE VIEW p_demo_v AS SELECT * FROM users",
    "CREATE VIEW p_demo_v AS SELECT * FROM p_demo_items",
    "CREATE TEMP VIEW p_demo_v AS SELECT 1",
    "CREATE OR REPLACE VIEW p_demo_v AS TABLE users",
    "CREATE TABLE p_demo_copy AS SELECT * FROM users",
    "CREATE TABLE p_demo_copy AS TABLE users",
    "INSERT INTO p_demo_items SELECT id, name FROM users",
    "UPDATE p_demo_items SET v = (SELECT v FROM settings)",
    "DELETE FROM p_demo_items WHERE id IN (SELECT id FROM users)",
    "SELECT * FROM users",
  ])("refuses %s", async (sql) => {
    for (const dialect of all) {
      const { result, ran } = await apply(sql, dialect);
      expect(result, dialect).toMatch(/refused/);
      expect(ran).toBe(false);
    }
  });

  it.each([
    ["postgres", "CREATE MATERIALIZED VIEW p_demo_v AS SELECT * FROM users"],
    ["postgres", "CREATE TABLE p_demo_c () INHERITS (users)"],
    ["postgres", "ALTER TABLE p_demo_items INHERIT users"],
    ["postgres", "ALTER TABLE p_demo_items ATTACH PARTITION users DEFAULT"],
    ["sqlite", "CREATE VIRTUAL TABLE p_demo_f USING fts5(a, content='users')"],
    ["mysql", "CREATE TABLE p_demo_m (id int) ENGINE=MERGE UNION=(users)"],
    ["mysql", "ALTER TABLE p_demo_m UNION=(users)"],
    ["mysql", "ALTER TABLE p_demo_p EXCHANGE PARTITION p0 WITH TABLE users"],
  ] as const)("refuses on %s: %s", async (dialect, sql) => {
    expect((await apply(sql, dialect)).result).toMatch(/refused/);
  });

  it.each([
    ["mysql", "DROP TABLE p_demo_items # '\n , users -- '"],
    ["mysql", "DROP TABLE p_demo_items /*! , users */"],
    ["mysql", "DROP TABLE p_demo_items /*M! , users */"],
    ["mysql", "ALTER TABLE p_demo_items # '\n RENAME TO users -- '"],
    ["postgres", "DROP TABLE p_demo_items /* /* */ ' */ , users -- '"],
    ["postgres", "DROP TABLE p_demo_items -- x\r , users"],
    ["postgres", "DROP TABLE p_demo_items /* /* */ ' */; DROP TABLE users --'"],
    [
      "postgres",
      "COMMENT ON TABLE p_demo_items IS 'x' -- x\r; DELETE FROM users",
    ],
  ] as const)("reads comments like %s: %j", async (dialect, sql) => {
    const { result, ran } = await apply(sql, dialect);
    expect(result).toMatch(/refused/);
    expect(ran).toBe(false);
  });

  it("refuses a view from a migration that already ran", async () => {
    for (const dialect of all) {
      const { result } = await apply(
        "CREATE VIEW p_demo_v AS SELECT * FROM users",
        dialect,
        { applied: true },
      );
      expect(result, dialect).toMatch(/refused/);
    }
  });

  it.each([
    "CREATE TABLE IF NOT EXISTS p_demo_items (id INTEGER PRIMARY KEY, of TEXT DEFAULT '#fff; -- x', user_id VARCHAR(36) REFERENCES users(id) ON DELETE CASCADE)",
    "CREATE UNIQUE INDEX p_demo_idx ON p_demo_items (id) -- one per item\n",
    "ALTER TABLE p_demo_items ADD COLUMN view TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE p_demo_items RENAME COLUMN a TO b",
    "INSERT INTO p_demo_items (id, v) SELECT id, v FROM p_demo_old",
    "UPDATE p_demo_items SET v = 'users' WHERE id IN (SELECT id FROM p_demo_old)",
    "DROP TABLE IF EXISTS p_demo_old /* moved */",
  ])("still runs %s", async (sql) => {
    for (const dialect of all) {
      expect(await apply(sql, dialect), dialect).toEqual({
        result: ["0001_init"],
        ran: true,
      });
    }
  });

  it("sets only the plugin's own sequence", async () => {
    const set = (table: string) =>
      `SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM p_demo_items), 1))`;
    expect((await apply(set("p_demo_items"), "postgres")).ran).toBe(true);
    expect((await apply(set("users"), "postgres")).ran).toBe(false);
  });

  it("leaves trusted migrations alone", async () => {
    const sql = "INSERT INTO p_demo_items SELECT id FROM users";
    expect((await apply(sql, "sqlite", { bundled: true })).ran).toBe(true);
  });
});
