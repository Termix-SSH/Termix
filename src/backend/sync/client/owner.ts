/**
 * Whose data this device's synced rows are.
 *
 * Unlinking keeps the sync ids, so linking the same account again meets its
 * own rows instead of adding a second copy of each. A server holds a sync id
 * only once for all of its accounts though, so the rows need new ones before
 * another account may take them.
 */

import crypto from "crypto";
import { eq } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import {
  createCurrentRepositoryContext,
  createCurrentSettingsRepository,
} from "../../database/repositories/factory.js";
import { listEntities } from "../../plugins/sync-registry.js";
import { SYNC_ID, wireId } from "../account-ids.js";
import { listStoredRows } from "../store.js";

const ownTables = () =>
  listEntities().filter(
    (entity) => entity.table && !entity.readOnly && !entity.load,
  );

/** Gives every row of the user a new sync id, also where another names it. */
export async function changeSyncIds(userId: string): Promise<void> {
  const { drizzle } = createCurrentRepositoryContext();
  const changed = new Map<string, string>();
  const entities = ownTables();
  for (const entity of entities) {
    if (entity.singleton) continue;
    for (const { syncId } of await listStoredRows(entity, userId)) {
      if (typeof syncId !== "string") continue;
      changed.set(wireId(userId, syncId), crypto.randomUUID());
    }
  }
  const renamed = (text: string) =>
    text.replace(SYNC_ID, (id) => changed.get(id) ?? id);

  for (const entity of entities) {
    const table = entity.table as SQLiteTable & Record<string, SQLiteColumn>;
    for (const row of await listStoredRows(entity, userId)) {
      const values: Record<string, string> = {};
      for (const [field, value] of Object.entries(row)) {
        if (typeof value !== "string") continue;
        if (field === "syncId") {
          values.syncId = changed.get(wireId(userId, value)) ?? value;
        } else if (!entity.encryptedFields.includes(field)) {
          const next = renamed(value);
          if (next !== value) values[field] = next;
        }
      }
      if (Object.keys(values).length === 0) continue;
      await drizzle.update(table).set(values).where(eq(table.id, row.id));
    }
  }
}

/** Call when a link starts or ends, with the account on the server. */
export async function claimData(
  userId: string,
  remoteUserId: string | null | undefined,
): Promise<void> {
  if (!remoteUserId) return;
  const settings = createCurrentSettingsRepository();
  const key = `sync_data_account:${userId}`;
  const before = await settings.get(key);
  if (before === remoteUserId) return;
  if (before) await changeSyncIds(userId);
  await settings.set(key, remoteUserId);
}
