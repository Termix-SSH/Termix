import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { CREATE_TABLES } from "../../../database/db/sqlite-tables.js";
import { migrateSchema } from "../../../database/db/sqlite-upgrade.js";

describe("secret age on an upgraded SQLite file", () => {
  it("dates only secrets never edited since they were made", () => {
    const sqlite = new Database(":memory:");
    sqlite.exec(CREATE_TABLES);
    for (const column of [
      "secret_changed_at",
      "secret_reminder",
      "secret_reminder_sent_at",
    ]) {
      sqlite.exec(`ALTER TABLE ssh_credentials DROP COLUMN ${column}`);
    }
    sqlite.exec(`
      INSERT INTO users (id, username, password_hash) VALUES ('u', 'u', 'h');
      INSERT INTO ssh_credentials (user_id, name, auth_type, created_at, updated_at)
      VALUES ('u', 'fresh', 'password', '2026-01-01', '2026-01-01'),
             ('u', 'edited', 'password', '2026-01-01', '2026-02-02');
    `);

    migrateSchema(sqlite);
    migrateSchema(sqlite);

    expect(
      sqlite
        .prepare("SELECT secret_changed_at AS at FROM ssh_credentials")
        .all(),
    ).toEqual([{ at: "2026-01-01" }, { at: null }]);
    sqlite.close();
  });
});
