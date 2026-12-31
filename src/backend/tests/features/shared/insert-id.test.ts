import Database from "better-sqlite3";
import { drizzle as sqlite } from "drizzle-orm/better-sqlite3";
import { drizzle as mysql } from "drizzle-orm/mysql-proxy";
import { drizzle as postgres } from "drizzle-orm/pg-proxy";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { describe, expect, it, vi } from "vitest";
import { insertId } from "../../../features/shared/insert-id.js";
import type { FeatureDatabase, FeatureTable } from "../../../features/types.js";

const table = sqliteTable("things", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
}) as unknown as FeatureTable<{ id: number }>;

const dbOf = (dialect: string, client: unknown) =>
  ({ dialect, client: () => client }) as unknown as FeatureDatabase;

describe("inserting a row for its id", () => {
  it("works on SQLite", async () => {
    const raw = new Database(":memory:");
    raw.exec(
      "CREATE TABLE things (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)",
    );
    const db = dbOf("sqlite", sqlite(raw));
    expect(await insertId(db, table, { name: "a" })).toBe(1);
    expect(await insertId(db, table, { name: "b" })).toBe(2);
    raw.close();
  });

  it.each([
    ["mysql", mysql, [{ insertId: 42, affectedRows: 1 }]],
    ["postgres", postgres, [[42]]],
  ] as const)("works on %s", async (dialect, drizzle, rows) => {
    const execute = vi.fn(async (_query: string) => ({ rows: [...rows] }));
    const db = dbOf(dialect, drizzle(execute));
    expect(await insertId(db, table, { name: "a" })).toBe(42);
    expect(execute.mock.calls[0][0].includes("returning")).toBe(
      dialect === "postgres",
    );
  });
});
