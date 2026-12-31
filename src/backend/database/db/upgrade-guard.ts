import type Database from "better-sqlite3";
import type { VersionProbe } from "../../upgrade/before-upgrade.js";

/**
 * This version opens databases from 26.10.0 and newer. The code that moved
 * older ones is gone, so those have to start on 26.12 once, which still has
 * it. electron/backend-failure.cjs looks for the first sentence.
 */
export const TOO_OLD_DATABASE_ERROR =
  "This database is from a Termix version older than 26.10. Start Termix 26.12.2 on it once, then update to this version. Docker image: ghcr.io/termix-ssh/termix:26.12.2. Desktop installer: https://github.com/Termix-SSH/Termix/releases/tag/v26.12.2. Your data was not changed.";

/**
 * 26.10.0 added sessions.external_session_ref on every engine. A database with
 * hosts but without that column is older. A new database has neither.
 */
export async function assertDatabaseNotTooOld(
  probe: Pick<VersionProbe, "hasTable" | "hasColumn">,
): Promise<void> {
  if (
    (await probe.hasTable("ssh_data")) &&
    !(await probe.hasColumn("sessions", "external_session_ref"))
  ) {
    throw new Error(TOO_OLD_DATABASE_ERROR);
  }
}

export function sqliteVersionProbe(database: Database.Database): VersionProbe {
  return {
    hasTable: (name) =>
      !!database
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        )
        .get(name),
    hasColumn: (table, column) =>
      (
        database.prepare(`PRAGMA table_info("${table}")`).all() as Array<{
          name: string;
        }>
      ).some((row) => row.name === column),
    setting: (key) => {
      try {
        const row = database
          .prepare("SELECT value FROM settings WHERE key = ?")
          .get(key) as { value?: string | null } | undefined;
        return row?.value ?? null;
      } catch {
        return null;
      }
    },
    addSetting: (key, value) => {
      database
        .prepare("INSERT INTO settings (key, value) VALUES (?, ?)")
        .run(key, value);
    },
  };
}
