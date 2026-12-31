import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FeatureMigrations } from "../../../features/migrations.js";

/**
 * A plugin shaped folder (manifest.json and migrations/sqlite) written from a
 * built-in feature's migrations, so the plugin test kit's createTestDb runs
 * the same SQL the server does.
 */
export function featureDir(id: string, migrations: FeatureMigrations): string {
  const dir = mkdtempSync(join(tmpdir(), `termix-feature-${id}-`));
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ id }));
  const sqliteDir = join(dir, "migrations", "sqlite");
  mkdirSync(sqliteDir, { recursive: true });
  for (const migration of migrations.sqlite) {
    writeFileSync(join(sqliteDir, `${migration.id}.sql`), migration.sql);
  }
  return dir;
}
