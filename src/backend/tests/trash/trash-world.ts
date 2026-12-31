import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { vi } from "vitest";
import { oldDatabase, oldEncryptionKey } from "../fixtures/old-database.js";

/** The accounts and hosts in the 26.12.2 fixture. */
export const TEST_USER = "va2Px-n-qNSqdMvGyyMNz";
export const ALICE = "x0H-JRFHyLeeTIIunmEKU";
export const WEB_01 = 2;
export const WEB_01_SYNC_ID = "e473f522-eed6-4b00-9130-303bd418e898";

export interface World {
  sqlite: Database.Database;
  rows(sql: string, ...args: unknown[]): Array<Record<string, unknown>>;
  close(): void;
}

/** A real 26.12.2 database, brought up to this version. */
export async function openWorld(): Promise<World> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-trash-"));
  vi.resetModules();
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("ALLOW_EMPTY_DATA_DIR", "true");
  vi.stubEnv("VERSION", "27.1.0");
  vi.stubEnv("DATABASE_KEY", "a".repeat(64));
  vi.stubEnv("DB_FILE_ENCRYPTION", "false");
  vi.stubEnv("ENCRYPTION_KEY", oldEncryptionKey("26.12.2"));
  vi.stubEnv("JWT_SECRET", "b".repeat(64));
  fs.writeFileSync(path.join(dir, "db.sqlite"), oldDatabase("26.12.2"));

  const db = await import("../../database/db/index.js");
  const { getSqlite } = await import("../../database/db/connection.js");
  await db.initializeDatabase();
  const { runCoreBootMigrations } = await import("../../boot.js");
  await runCoreBootMigrations();
  const { registerCoreSyncEntities } = await import("../../sync/entities.js");
  registerCoreSyncEntities();
  const sqlite = getSqlite();
  return {
    sqlite,
    rows: (sql, ...args) =>
      sqlite.prepare(sql).all(...args) as Array<Record<string, unknown>>,
    close: () => {
      db.closeDatabase();
      vi.unstubAllEnvs();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Every row of every table but the trash and the logs, by table. */
export function dump(world: World): Record<string, unknown[]> {
  const tables = world
    .rows(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    .map((row) => String(row.name))
    .filter((name) => name !== "trash_items" && name !== "audit_logs");
  return Object.fromEntries(
    tables.map((name) => [name, world.rows(`SELECT * FROM "${name}"`)]),
  );
}
