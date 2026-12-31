/**
 * The per-record sync bookkeeping in sync_records. See the table's comment in
 * schema.ts for what the columns mean on a server and on a desktop.
 */

import { and, asc, eq, gt, inArray, isNotNull, sql } from "drizzle-orm";
import { syncConflicts, syncRecords } from "../database/db/schema.js";
import {
  decryptSystemSecret,
  encryptSystemSecret,
} from "../crypto/system-secret-crypto.js";
import { createCurrentRepositoryContext } from "../database/repositories/factory.js";

export type SyncRecord = typeof syncRecords.$inferSelect;
type SyncConflict = typeof syncConflicts.$inferSelect;

export function recordKey(entityType: string, syncId: string): string {
  return `${entityType}\u0000${syncId}`;
}

function db() {
  return createCurrentRepositoryContext().drizzle;
}

export async function listRecords(
  userId: string,
  entityType?: string,
): Promise<Map<string, SyncRecord>> {
  const rows = await db()
    .select()
    .from(syncRecords)
    .where(
      entityType
        ? and(
            eq(syncRecords.userId, userId),
            eq(syncRecords.entityType, entityType),
          )
        : eq(syncRecords.userId, userId),
    );
  return new Map(
    rows.map((row) => [recordKey(row.entityType, row.syncId), row]),
  );
}

export async function getRecord(
  userId: string,
  entityType: string,
  syncId: string,
): Promise<SyncRecord | null> {
  const [row] = await db()
    .select()
    .from(syncRecords)
    .where(
      and(
        eq(syncRecords.userId, userId),
        eq(syncRecords.entityType, entityType),
        eq(syncRecords.syncId, syncId),
      ),
    )
    .limit(1);
  return row ?? null;
}

interface RecordValues {
  revision: number;
  seq?: number;
  hash: string | null;
  deleted: boolean;
  error?: string | null;
  errorHash?: string | null;
}

function recordColumns(values: RecordValues) {
  return {
    revision: values.revision,
    // What it said last stays known, for a copy that waits in the trash.
    ...(values.deleted ? {} : { hash: values.hash }),
    deleted: values.deleted,
    error: values.error ?? null,
    errorHash: values.errorHash ?? null,
    updatedAt: new Date().toISOString(),
    ...(values.seq !== undefined ? { seq: values.seq } : {}),
  };
}

export async function putRecord(
  userId: string,
  entityType: string,
  syncId: string,
  values: RecordValues,
): Promise<void> {
  const set = recordColumns(values);
  const existing = await getRecord(userId, entityType, syncId);
  if (existing) {
    await db()
      .update(syncRecords)
      .set(set)
      .where(eq(syncRecords.id, existing.id));
  } else {
    await db()
      .insert(syncRecords)
      .values({ userId, entityType, syncId, seq: 0, ...set });
  }
}

interface RecordChange {
  entityType: string;
  syncId: string;
  /** The record there is now, so it does not have to be looked up. */
  current: SyncRecord | undefined;
  values: RecordValues;
}

const INSERT_BATCH = 200;

/** Many records at once: new ones go in together, others one by one. */
export async function putRecords(
  userId: string,
  changes: RecordChange[],
): Promise<void> {
  const added = [];
  for (const { entityType, syncId, current, values } of changes) {
    const row = recordColumns(values);
    if (current) {
      await db()
        .update(syncRecords)
        .set(row)
        .where(eq(syncRecords.id, current.id));
    } else {
      added.push({ userId, entityType, syncId, seq: 0, ...row });
    }
  }
  for (let i = 0; i < added.length; i += INSERT_BATCH) {
    await db()
      .insert(syncRecords)
      .values(added.slice(i, i + INSERT_BATCH));
  }
}

export async function setRecordError(
  userId: string,
  entityType: string,
  syncId: string,
  error: string,
  errorHash: string,
): Promise<void> {
  const existing = await getRecord(userId, entityType, syncId);
  if (existing) {
    await db()
      .update(syncRecords)
      .set({ error, errorHash })
      .where(eq(syncRecords.id, existing.id));
  } else {
    await db().insert(syncRecords).values({
      userId,
      entityType,
      syncId,
      revision: 0,
      seq: 0,
      hash: null,
      deleted: false,
      error,
      errorHash,
    });
  }
}

export async function clearRecordErrors(userId: string): Promise<void> {
  await db()
    .update(syncRecords)
    .set({ error: null, errorHash: null })
    .where(eq(syncRecords.userId, userId));
}

export async function listRecordErrors(userId: string): Promise<SyncRecord[]> {
  const rows = await db()
    .select()
    .from(syncRecords)
    .where(eq(syncRecords.userId, userId));
  return rows.filter((row) => !!row.error);
}

/** Records of a desktop that could not be stored as sent. See client/kept.ts. */
export async function listKept(
  userId: string,
  entityType?: string,
  syncId?: string,
): Promise<Array<{ entityType: string; syncId: string; kept: string }>> {
  const rows = await db()
    .select({
      entityType: syncRecords.entityType,
      syncId: syncRecords.syncId,
      kept: syncRecords.kept,
    })
    .from(syncRecords)
    .where(
      and(
        eq(syncRecords.userId, userId),
        isNotNull(syncRecords.kept),
        entityType ? eq(syncRecords.entityType, entityType) : undefined,
        syncId ? eq(syncRecords.syncId, syncId) : undefined,
      ),
    );
  return rows.flatMap((row) => (row.kept ? [{ ...row, kept: row.kept }] : []));
}

export async function setKept(
  userId: string,
  entityType: string,
  syncId: string,
  kept: string | null,
): Promise<void> {
  const existing = await getRecord(userId, entityType, syncId);
  if (existing) {
    if (existing.kept === kept) return;
    await db()
      .update(syncRecords)
      .set({ kept })
      .where(eq(syncRecords.id, existing.id));
  } else if (kept !== null) {
    await db().insert(syncRecords).values({ userId, entityType, syncId, kept });
  }
}

/** The largest seq the column holds: a 32-bit integer on Postgres and MySQL. */
const MAX_SEQ = 2_147_483_647;

export async function listChanges(
  userId: string,
  cursor: number,
  limit: number,
  types?: string[],
): Promise<SyncRecord[]> {
  const conditions = [
    eq(syncRecords.userId, userId),
    // Postgres rejects a bound value the column cannot hold.
    gt(syncRecords.seq, Math.min(cursor, MAX_SEQ)),
  ];
  if (types && types.length > 0) {
    conditions.push(inArray(syncRecords.entityType, types));
  }
  return db()
    .select()
    .from(syncRecords)
    .where(and(...conditions))
    .orderBy(asc(syncRecords.seq))
    .limit(limit);
}

export async function deleteRecordsForUser(userId: string): Promise<void> {
  await db().delete(syncRecords).where(eq(syncRecords.userId, userId));
  await db().delete(syncConflicts).where(eq(syncConflicts.userId, userId));
}

interface SeqCounter {
  next: number;
  /** The last seq the table held when this server started. */
  kept: number;
  /** The first seq this server gave out itself. */
  first: number;
}

let counter: Promise<SeqCounter> | null = null;

const SEQ_EPOCH = Date.UTC(2026, 0, 1);

async function startCounter(): Promise<SeqCounter> {
  const [row] = await db()
    .select({ max: sql<number>`max(${syncRecords.seq})` })
    .from(syncRecords);
  const max = Number(row?.max ?? 0);
  const kept = Number.isFinite(max) ? max : 0;
  const seconds = Math.floor((Date.now() - SEQ_EPOCH) / 1000);
  // Half the range stays free for a clock that is far ahead.
  const first = Math.max(kept + 1, Math.min(seconds, MAX_SEQ >> 1));
  return { next: first, kept, first };
}

function seqCounter(): Promise<SeqCounter> {
  counter ??= startCounter().catch((error) => {
    counter = null;
    throw error;
  });
  return counter;
}

/**
 * The next position in the change feed. One counter for every user, so a
 * seq is never reused; a single process owns it. It starts after the last one
 * in the table and after the seconds since 2026, so a server restored from a
 * backup does not give out numbers its desktops have seen before. A changed
 * row has its seq as its revision for the same reason.
 */
export async function allocateSeq(): Promise<number> {
  return (await seqCounter()).next++;
}

/**
 * Where a server restored from a backup left off, when `cursor` is past that:
 * what the desktop read after it is only on the desktop now. Null when this
 * server has everything the desktop read.
 */
export async function restoredTo(cursor: number): Promise<number | null> {
  const { kept, first } = await seqCounter();
  // The numbers in between were given out before the restore.
  return cursor > kept && cursor < first ? kept : null;
}

/** Test seam. */
export function resetSeq(): void {
  counter = null;
}

/** A conflict's row has the passwords and keys of what it holds in the clear. */
async function openConflict(conflict: SyncConflict): Promise<SyncConflict> {
  const localRow = await decryptSystemSecret(conflict.localRow).catch(() => "");
  return { ...conflict, localRow };
}

/**
 * Keeps a version of a row that lost to the server's. One row can have
 * several, since the user may edit it again before settling the first.
 */
export async function saveConflict(
  userId: string,
  entityType: string,
  syncId: string,
  localRow: Record<string, unknown>,
  serverRevision: number,
): Promise<void> {
  const plain = JSON.stringify(localRow);
  const others = await db()
    .select()
    .from(syncConflicts)
    .where(
      and(
        eq(syncConflicts.userId, userId),
        eq(syncConflicts.entityType, entityType),
        eq(syncConflicts.syncId, syncId),
      ),
    );
  for (const other of others) {
    if ((await openConflict(other)).localRow === plain) return;
  }
  await db()
    .insert(syncConflicts)
    .values({
      userId,
      entityType,
      syncId,
      localRow: await encryptSystemSecret(plain),
      serverRevision,
    });
}

export async function listConflicts(userId: string): Promise<SyncConflict[]> {
  const rows = await db()
    .select()
    .from(syncConflicts)
    .where(eq(syncConflicts.userId, userId))
    .orderBy(asc(syncConflicts.createdAt), asc(syncConflicts.id));
  return Promise.all(rows.map(openConflict));
}

export async function getConflict(
  userId: string,
  id: number,
): Promise<SyncConflict | null> {
  const [row] = await db()
    .select()
    .from(syncConflicts)
    .where(and(eq(syncConflicts.userId, userId), eq(syncConflicts.id, id)))
    .limit(1);
  return row ? openConflict(row) : null;
}

export async function deleteConflict(
  userId: string,
  id: number,
): Promise<void> {
  await db()
    .delete(syncConflicts)
    .where(and(eq(syncConflicts.userId, userId), eq(syncConflicts.id, id)));
}
