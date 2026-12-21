import { createTestDb, type TestDb } from "../../../plugins/sdk/testing.js";
import { migrations } from "../../../features/sync/migrations.js";

/** A test database with the sync feature's own migrations applied. */
export async function createSyncDb(): Promise<TestDb> {
  const db = await createTestDb("sync", { skipMigrations: true });
  for (const migration of migrations.sqlite) {
    db.sqlite.exec(migration.sql);
    db.applied.push(migration.id);
  }
  return db;
}
