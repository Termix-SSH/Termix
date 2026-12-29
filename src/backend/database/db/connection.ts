/** The open database. `index.ts` opens it at startup, everything else reads it here. */

import type Database from "better-sqlite3";
import type { PortableDatabase } from "../repositories/database-context.js";
import { resolveDatabaseDialect } from "./dialect.js";

let db: PortableDatabase | undefined;
let sqlite: Database.Database | undefined;

export function setDatabase(
  opened: PortableDatabase,
  sqliteHandle?: Database.Database,
): void {
  db = opened;
  sqlite = sqliteHandle;
}

export function getDb(): PortableDatabase {
  if (!db) {
    throw new Error(
      "Database not initialized. Ensure initializeDatabase() is called before accessing db.",
    );
  }
  return db;
}

export function getSqlite(): Database.Database {
  if (!sqlite) {
    const dialect = resolveDatabaseDialect();
    if (dialect !== "sqlite") {
      throw new Error(
        `No SQLite handle: DATABASE_DIALECT is "${dialect}". This caller needs a ` +
          `synchronous query, which only SQLite offers. Give it an async path instead.`,
      );
    }
    throw new Error(
      "SQLite not initialized. Ensure initializeDatabase() is called before accessing sqlite.",
    );
  }
  return sqlite;
}


