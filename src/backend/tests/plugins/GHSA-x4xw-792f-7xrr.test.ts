import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  snippetAccess,
  snippetSchedules,
} from "../../features/snippets/tables.js";
import { homepageItems } from "../../features/homepage/tables.js";
import { shares } from "../../features/session-sharing/tables.js";

let sqlite: Database.Database;

vi.mock("../../database/db/connection.js", () => ({
  getDb: () => drizzle(sqlite),
}));

const { registerTable, resetPluginData } =
  await import("../../plugins/data.js");
const { importUserPluginRows } = await import("../../plugins/user-data.js");
const { createTableSql } = await import("../../plugins/table-builder.js");

const tables = [
  ["snippets", snippetAccess],
  ["snippets", snippetSchedules],
  ["session-sharing", shares],
  ["homepage", homepageItems],
] as const;
let file: Database.Database;

beforeEach(() => {
  sqlite = new Database(":memory:");
  file = new Database(":memory:");
  for (const db of [sqlite, file]) {
    db.exec("CREATE TABLE users (id TEXT PRIMARY KEY)");
    db.exec("CREATE TABLE ssh_data (id INTEGER PRIMARY KEY, user_id TEXT)");
    db.exec("INSERT INTO users VALUES ('me')");
    db.exec("INSERT INTO ssh_data VALUES (1, 'me')");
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

const count = (table: string) =>
  (sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number })
    .n;

it("never takes access rows from a file", async () => {
  file.exec(`INSERT INTO p_snippets_snippet_access (snippet_id, user_id, granted_by)
    VALUES (7, 'me', 'me')`);
  file.exec(`INSERT INTO p_session_sharing_shares
    (id, host_id, owner_user_id, protocol, session_id, share_type, expires_at)
    VALUES ('s', 1, 'me', 'ssh', 'live', 'link', '2999-01-01')`);
  await importUserPluginRows(file, "me");
  expect(count("p_snippets_snippet_access")).toBe(0);
  expect(count("p_session_sharing_shares")).toBe(0);
});

it("skips a row that names another row by its number", async () => {
  file.exec(`INSERT INTO p_snippets_schedules
    (user_id, snippet_id, target, repeat_rule, zone, time_limit, pinned_content, pinned_name)
    VALUES ('me', 7, '{}', '{}', 'UTC', 5, 'id', 'x')`);
  expect(await importUserPluginRows(file, "me")).toEqual({
    imported: 0,
    skipped: 1,
    errors: [],
  });
});

it("still brings homepage items in, outside of their old folder", async () => {
  file.exec(`INSERT INTO p_homepage_homepage_items (user_id, type_id, folder_id)
    VALUES ('me', 'link', 9)`);
  expect(await importUserPluginRows(file, "me")).toMatchObject({ imported: 1 });
  expect(
    sqlite.prepare("SELECT folder_id FROM p_homepage_homepage_items").get(),
  ).toEqual({ folder_id: null });
});
