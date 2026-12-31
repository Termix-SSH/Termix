/** What a restored server does around its first start. Called by starter.ts. */

import fs from "node:fs";
import path from "node:path";
import { databaseLogger } from "../logging/logger.js";
import type { DatabaseDialect } from "../database/db/dialect.js";
import { RESTORE_DIR } from "./files.js";
import {
  applyRestore,
  finishRestore,
  finishUndo,
  needsRemoteUndo,
  restoreWaits,
} from "./swap.js";

/** Before the settings file is read. */
export function putRestoredDataInPlace(dataDir: string): void {
  const result = applyRestore(dataDir, { countTry: true });
  if (result === "none") {
    clearUploads(dataDir);
    return;
  }
  databaseLogger.info(`Restore from a backup: ${result}`, {
    operation: "server_restore_start",
  });
}

/** An upload nobody finished, or one that was refused, only takes space. */
function clearUploads(dataDir: string): void {
  const root = path.join(dataDir, RESTORE_DIR);
  let names: string[];
  try {
    names = fs.readdirSync(root);
  } catch {
    return;
  }
  for (const name of names) {
    if (name === "failed.json") continue;
    try {
      fs.rmSync(path.join(root, name), { recursive: true, force: true });
    } catch {
      // Tried again at the next start.
    }
  }
}

/**
 * Before the database opens. A restore that never started left its rows in the
 * Postgres or MySQL database, and those open with no key of this server.
 */
export async function undoRemoteRestore(
  dataDir: string,
  dialect: DatabaseDialect,
): Promise<void> {
  if (!needsRemoteUndo(dataDir)) return;
  if (dialect !== "sqlite") {
    const { connectRemoteDatabase } = await import("../database/db/connect.js");
    const { openRemoteSession } = await import("./remote-session.js");
    const { dropTermixTables } = await import("./write-database.js");
    const db = await connectRemoteDatabase(dialect);
    try {
      const session = await openRemoteSession(dialect, db);
      try {
        await dropTermixTables(session);
      } finally {
        session.close();
      }
    } finally {
      const { $client } = db as unknown as {
        $client?: { end?: () => Promise<void> };
      };
      await $client?.end?.();
    }
  }
  finishUndo(dataDir);
}

/** Once the database is open. Three starts that throw here bring the old data back. */
export function assertRestored(dataDir: string, noUsers: boolean): void {
  if (noUsers && restoreWaits(dataDir)) {
    throw new Error("The restored database has no accounts");
  }
}

/** After a good start. The old data goes, and the audit log hears about it. */
export async function noteRestore(dataDir: string): Promise<void> {
  try {
    const note = finishRestore(dataDir);
    if (!note) return;
    const { logAudit } = await import("../audit/audit-logger.js");
    await logAudit({
      userId: null,
      username: note.by,
      action: "restore_server_backup",
      resourceType: "server_backup",
      resourceName: note.file,
      details: JSON.stringify({
        createdAt: note.createdAt,
        version: note.version,
        users: note.users,
        hosts: note.hosts,
      }),
      ipAddress: note.ipAddress,
      success: true,
    });
    databaseLogger.success("This server was restored from a backup", {
      operation: "server_restore_done",
      backupVersion: note.version,
    });
    // Its next run is counted from now, not from the server it came from.
    const { forgetNextBackup } = await import("./schedule.js");
    await forgetNextBackup();
  } catch (error) {
    databaseLogger.error("Could not finish the restore", error, {
      operation: "server_restore_done",
    });
  }
}
