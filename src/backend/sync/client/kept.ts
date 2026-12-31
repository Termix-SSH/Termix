/**
 * What a desktop could not store the way its server sent it.
 *
 * A host may name a credential that does not sync to this device or has not
 * arrived yet, so the link is stored empty. Sending that back would clear it
 * on the server. The sent value is remembered next to what was stored, stands
 * in for it until someone changes the field here, and is written again once
 * the missing record is here.
 */

import { and, eq, inArray } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import type { SyncRow } from "../../plugins/sdk/backend.js";
import {
  decryptSystemSecret,
  encryptSystemSecret,
} from "../../crypto/system-secret-crypto.js";
import { createCurrentRepositoryContext } from "../../database/repositories/factory.js";
import {
  getEntity,
  listEntities,
  type RegisteredSyncEntity,
} from "../../plugins/sync-registry.js";
import { storedIds, SYNC_ID, wireId } from "../account-ids.js";
import { listKept, setKept } from "../records.js";
import {
  createResolvers,
  hashOf,
  loadWireRow,
  writeWireRow,
  type WireRow,
} from "../store.js";
import { sameValue, sentFields } from "../wire.js";

interface Kept {
  fields: Record<string, { sent: unknown; stored: unknown }>;
  /** The whole row, when there was no place for it at all. */
  row?: SyncRow;
  /** Sync ids in there that this device does not have. */
  missing: string[];
}

const ID_BATCH = 500;

/** Which of these records are on this device. */
async function present(userId: string, ids: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  if (ids.length === 0) return found;
  const db = createCurrentRepositoryContext().drizzle;
  for (const entity of listEntities()) {
    if (!entity.table || entity.singleton) continue;
    const table = entity.table as SQLiteTable & Record<string, SQLiteColumn>;
    for (let i = 0; i < ids.length; i += ID_BATCH) {
      const rows = await db
        .select({ syncId: table.syncId })
        .from(table)
        .where(
          and(
            eq(table[entity.userColumn], userId),
            inArray(
              table.syncId,
              storedIds(userId, ids.slice(i, i + ID_BATCH)),
            ),
          ),
        );
      for (const row of rows) found.add(wireId(userId, String(row.syncId)));
    }
  }
  return found;
}

async function readKept(
  userId: string,
  entityType?: string,
  syncId?: string,
): Promise<Array<{ entityType: string; syncId: string; kept: Kept }>> {
  const out = [];
  for (const row of await listKept(userId, entityType, syncId)) {
    try {
      const kept = JSON.parse(await decryptSystemSecret(row.kept)) as Kept;
      out.push({ ...row, kept });
    } catch {
      // Unreadable, so what is stored has to do.
    }
  }
  return out;
}

/** Call after writing `sent`: notes what did not make it into the row. */
export async function noteKept(
  entity: RegisteredSyncEntity,
  userId: string,
  sent: SyncRow,
): Promise<void> {
  const syncId = String(sent.syncId);
  const stored = entity.readOnly
    ? null
    : await loadWireRow(entity, userId, syncId, createResolvers(userId));
  const fields: Kept["fields"] = {};
  if (stored) {
    for (const [field, value] of sentFields(entity, sent)) {
      // A field this version does not know stays with the server.
      if (!(field in stored.wire)) continue;
      if (sameValue(value, stored.wire[field])) continue;
      fields[field] = { sent: value, stored: stored.wire[field] };
    }
  }
  // A read-only copy is only of interest for what it points at.
  const row = stored ? undefined : sent;
  const text = JSON.stringify(row ?? fields);
  const ids = [...new Set(text.match(SYNC_ID) ?? [])].filter(
    (id) => id !== syncId,
  );
  const here = await present(userId, ids);
  const missing = ids.filter((id) => !here.has(id));
  const nothing = entity.readOnly
    ? missing.length === 0
    : !row && Object.keys(fields).length === 0;
  await setKept(
    userId,
    entity.type,
    syncId,
    nothing
      ? null
      : await encryptSystemSecret(
          JSON.stringify({ fields, row, missing } satisfies Kept),
        ),
  );
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** `now` with what was sent wherever it still is what was stored then. */
function putBack(now: unknown, stored: unknown, sent: unknown): unknown {
  if (sameValue(now, stored)) return sent;
  if (!isObject(now) || !isObject(stored) || !isObject(sent)) return now;
  const out = { ...now };
  for (const [key, value] of Object.entries(sent)) {
    out[key] = putBack(now[key], stored[key], value);
  }
  return out;
}

async function withKept(
  entity: RegisteredSyncEntity,
  row: WireRow,
  kept: Kept,
): Promise<WireRow> {
  const wire = { ...row.wire };
  for (const [field, { sent, stored }] of Object.entries(kept.fields)) {
    wire[field] = putBack(wire[field], stored, sent);
  }
  return { ...row, wire, hash: await hashOf(entity, wire) };
}

/** Puts back what was sent into rows on their way to the server. */
export async function restoreKept(
  entity: RegisteredSyncEntity,
  userId: string,
  rows: Map<string, WireRow>,
  only?: string,
): Promise<void> {
  if (entity.readOnly) return;
  for (const { syncId, kept } of await readKept(userId, entity.type, only)) {
    const row = rows.get(syncId);
    if (row) {
      rows.set(syncId, await withKept(entity, row, kept));
    } else if (kept.row) {
      const hash = await hashOf(entity, kept.row);
      rows.set(syncId, { syncId, wire: kept.row, hash });
    }
  }
}

/** Writes rows again whose missing records are here now. */
export async function relink(userId: string): Promise<void> {
  const waiting = (await readKept(userId)).filter(
    ({ kept }) => kept.missing.length > 0,
  );
  const wanted = new Set(waiting.flatMap(({ kept }) => kept.missing));
  const here = await present(userId, [...wanted]);
  for (const { entityType, syncId, kept } of waiting) {
    if (!kept.missing.some((id) => here.has(id))) continue;
    const entity = getEntity(entityType);
    if (!entity) continue;
    const resolvers = createResolvers(userId);
    let wire = kept.row;
    if (!entity.readOnly) {
      const row = await loadWireRow(entity, userId, syncId, resolvers);
      if (row) wire = (await withKept(entity, row, kept)).wire;
      else if (!kept.row) continue;
    }
    if (!wire) continue;
    await writeWireRow(entity, userId, wire, resolvers);
    await noteKept(entity, userId, wire);
  }
}
