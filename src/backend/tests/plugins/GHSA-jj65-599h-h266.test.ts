import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sources } from "../../features/secret-sources/tables.js";
import { profiles } from "../../features/vault/tables.js";

let sqlite: Database.Database;

vi.mock("../../database/db/connection.js", () => ({
  getDb: () => drizzle(sqlite),
}));

const { registerTable, resetPluginData } =
  await import("../../plugins/data.js");
const { importUserPluginRows } = await import("../../plugins/user-data.js");
const { createTableSql } = await import("../../plugins/table-builder.js");

const tables = [
  ["vault", profiles],
  ["secret-sources", sources],
] as const;
let file: Database.Database;

beforeEach(() => {
  sqlite = new Database(":memory:");
  file = new Database(":memory:");
  for (const db of [sqlite, file]) {
    db.exec("CREATE TABLE users (id TEXT PRIMARY KEY)");
    db.exec("INSERT INTO users VALUES ('me')");
    for (const [plugin, definition] of tables) {
      for (const statement of createTableSql("sqlite", plugin, definition)) {
        db.exec(statement);
      }
    }
  }
  for (const [plugin, definition] of tables) registerTable(plugin, definition);
});

afterEach(() => {
  resetPluginData();
  sqlite.close();
  file.close();
});

it("never takes the shared mark from a file", async () => {
  file.exec(`INSERT INTO p_vault_profiles
    (user_id, name, vault_addr, ssh_role, shared)
    VALUES ('me', 'prod', 'https://vault.example.com', 'ops', 1)`);
  file.exec(`INSERT INTO p_secret_sources_sources
    (id, user_id, name, kind, base_url, shared)
    VALUES ('s1', 'me', 'team', 'onepassword', 'https://op.example.com', 1)`);

  expect(await importUserPluginRows(file, "me")).toMatchObject({
    imported: 2,
    errors: [],
  });
  for (const table of ["p_vault_profiles", "p_secret_sources_sources"]) {
    expect(sqlite.prepare(`SELECT shared FROM ${table}`).get()).toEqual({
      shared: 0,
    });
  }
});
