import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { CREATE_TABLES } from "../../../database/db/sqlite-tables.js";
import { migrateSchema } from "../../../database/db/sqlite-upgrade.js";
import { oldDatabase } from "../../fixtures/old-database.js";

const layout = (db: Database.Database) =>
  db.prepare("SELECT type, name, sql FROM sqlite_master").all();

it("changes nothing when the disk fills up, and goes on once there is room", () => {
  const db = new Database(oldDatabase("26.10.0"));
  db.exec(CREATE_TABLES);
  const before = layout(db);

  db.pragma("max_page_count = 1");
  expect(() => migrateSchema(db)).toThrow(/full/);
  expect(layout(db)).toEqual(before);

  db.pragma("max_page_count = 1000000");
  migrateSchema(db);
  expect(layout(db)).not.toEqual(before);
  expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
  db.close();
});
