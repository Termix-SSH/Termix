/** Lets the real repositories run on an in-memory SQLite database. */
import type Database from "better-sqlite3";
import { setDatabase } from "../../database/db/connection.js";
import { TestSqliteDatabase } from "../database/repositories/test-support.js";

export async function openRealDatabase(): Promise<{
  sqlite: Database.Database;
  close: () => Promise<void>;
}> {
  const database = new TestSqliteDatabase("sqlite");
  const { drizzle } = await database.connect();
  const sqlite = (drizzle as unknown as { $client: Database.Database }).$client;
  setDatabase(drizzle, sqlite);
  return { sqlite, close: () => database.close() };
}

/** Adds accounts, each named after its id. */
export function addUsers(sqlite: Database.Database, ...ids: string[]): void {
  const insert = sqlite.prepare(
    "INSERT INTO users (id, username, password_hash) VALUES (?, ?, 'h')",
  );
  for (const id of ids) insert.run(id, id);
}
