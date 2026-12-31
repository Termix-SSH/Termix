/**
 * Reading and writing a registered entity's rows, whatever table they are in.
 *
 * Every registration names a drizzle table with an id, a syncId (unless it is
 * a singleton) and an owner column, and that is all this relies on. Writes
 * read the row back by its key rather than using RETURNING, which MySQL lacks.
 */

import crypto from "crypto";
import {
  and,
  eq,
  getTableColumns,
  getTableName,
  inArray,
  type SQL,
} from "drizzle-orm";
import type {
  SQLiteColumn,
  SQLiteTableWithColumns,
  TableConfig,
} from "drizzle-orm/sqlite-core";
import type { SyncRow } from "../plugins/sdk/backend.js";
import { createCurrentRepositoryContext } from "../database/repositories/factory.js";
import { insertSealed } from "../database/repositories/returning.js";
import { DataCrypto } from "../crypto/data-crypto.js";
import { SystemCrypto } from "../crypto/system-crypto.js";
import { syncLogger } from "../logging/logger.js";
import { stripSecrets } from "../hosts/credential-storage.js";
import type { DeleteMode } from "../trash/trash.js";
import { isPerUser } from "../database/db/sync-id-index.js";
import { isEmbeddedBackend } from "../http/embedded-host.js";
import { accountId, storedIds, wireId } from "./account-ids.js";
import { getRecord } from "./records.js";
import {
  getEntity,
  rowSyncs,
  CORE_OWNER,
  type RegisteredSyncEntity,
} from "../plugins/sync-registry.js";
import {
  decryptFields,
  deserializeReferences,
  encryptFields,
  hashWire,
  serializeReferences,
  singletonSyncId,
  toWire,
  toWritable,
  type ResolveId,
  type ResolveSyncId,
} from "./wire.js";
import { getErrorMessage } from "../utils/error-message.js";

/** A registered table; its columns are only known at run time. */
type AnyTable = SQLiteTableWithColumns<TableConfig> &
  Record<string, SQLiteColumn>;

function tableOf(entity: RegisteredSyncEntity): AnyTable {
  if (!entity.table) {
    throw new Error(`Sync entity "${entity.type}" has no table`);
  }
  return entity.table as AnyTable;
}

function db() {
  return createCurrentRepositoryContext().drizzle;
}

function ownerColumn(entity: RegisteredSyncEntity) {
  const column = tableOf(entity)[entity.userColumn];
  if (!column) {
    throw new Error(
      `Sync entity "${entity.type}" has no ${entity.userColumn} column`,
    );
  }
  return column;
}

function locate(
  entity: RegisteredSyncEntity,
  userId: string,
  syncId: string,
): SQL {
  const table = tableOf(entity);
  if (entity.singleton) return eq(ownerColumn(entity), userId);
  return and(
    inArray(table.syncId, storedIds(userId, [syncId])),
    eq(ownerColumn(entity), userId),
  )!;
}

let hashKey: Buffer | null = null;

async function getHashKey(): Promise<Buffer> {
  if (!hashKey) {
    const secret = await SystemCrypto.getInstance().getEncryptionKey();
    hashKey = Buffer.from(
      crypto.hkdfSync(
        "sha256",
        secret,
        Buffer.alloc(0),
        "termix-sync-hash",
        32,
      ),
    );
  }
  return hashKey;
}

/** Test seam. */
export function resetHashKey(): void {
  hashKey = null;
}

/** The hash a wire row has once it is stored exactly as it is. */
export async function hashOf(
  entity: RegisteredSyncEntity,
  wire: SyncRow,
): Promise<string> {
  return hashWire(entity, wire, await getHashKey());
}

export async function listStoredRows(
  entity: RegisteredSyncEntity,
  userId: string,
): Promise<SyncRow[]> {
  const rows = (await db()
    .select()
    .from(tableOf(entity))
    .where(eq(ownerColumn(entity), userId))) as SyncRow[];
  return rows;
}

export async function findStoredRow(
  entity: RegisteredSyncEntity,
  userId: string,
  syncId: string,
): Promise<SyncRow | null> {
  const [row] = (await db()
    .select()
    .from(tableOf(entity))
    .where(locate(entity, userId, syncId))
    .limit(1)) as SyncRow[];
  return row ?? null;
}

/** A desktop keeps syncing while this server refuses to save passwords and keys. */
function withoutRefusedSecrets(
  entity: RegisteredSyncEntity,
  row: SyncRow,
): SyncRow {
  if (entity.owner !== "core") return row;
  if (entity.type === "hosts") return stripSecrets("ssh_data", row) as SyncRow;
  if (entity.type === "sshCredentials") {
    return stripSecrets("ssh_credentials", row) as SyncRow;
  }
  return row;
}

/** The user's rows whose `fields` equal the inbound row's. */
async function findRowsMatching(
  entity: RegisteredSyncEntity,
  userId: string,
  resolved: SyncRow,
  fields: readonly string[],
  limit?: number,
): Promise<SyncRow[]> {
  const table = tableOf(entity);
  const conditions: SQL[] = [eq(ownerColumn(entity), userId)];
  for (const field of fields) {
    const value = resolved[field];
    if (value === null || value === undefined || !table[field]) return [];
    conditions.push(eq(table[field], value));
  }
  const query = db()
    .select()
    .from(table)
    .where(and(...conditions));
  return (await (limit ? query.limit(limit) : query)) as SyncRow[];
}

/**
 * The row a write should take over instead of adding one: a matchOn match,
 * or a row that never synced and has the same matchUnsynced fields. That
 * second kind is data a device had before it linked, so the server's copy
 * of the same thing replaces it rather than landing beside it.
 */
async function findAdoptableRow(
  entity: RegisteredSyncEntity,
  userId: string,
  resolved: SyncRow,
): Promise<SyncRow | null> {
  if (entity.singleton) return null;
  if (entity.matchOn?.length) {
    const [row] = await findRowsMatching(
      entity,
      userId,
      resolved,
      entity.matchOn,
      1,
    );
    if (row) return row;
  }
  if (!entity.matchUnsynced?.length) return null;
  const rows = await findRowsMatching(
    entity,
    userId,
    resolved,
    entity.matchUnsynced,
  );
  for (const row of rows) {
    if (!(await rowSyncs(entity, row))) continue;
    if (typeof row.syncId !== "string") return row;
    const syncId = wireId(userId, row.syncId);
    if (!(await getRecord(userId, entity.type, syncId))) return row;
  }
  return null;
}

/** The local ids of the user's own rows, by sync id. Unknown ones are left out. */
export async function findStoredIds(
  entity: RegisteredSyncEntity,
  userId: string,
  syncIds: string[],
): Promise<Record<string, number>> {
  const ids: Record<string, number> = {};
  if (entity.singleton || !entity.table) return ids;
  if (syncIds.length === 0) return ids;
  const table = tableOf(entity);
  const rows = await db()
    .select({ id: table.id, syncId: table.syncId })
    .from(table)
    .where(
      and(
        eq(ownerColumn(entity), userId),
        inArray(table.syncId, storedIds(userId, syncIds)),
      ),
    );
  for (const row of rows) {
    if (typeof row.id === "number") ids[wireId(userId, row.syncId)] = row.id;
  }
  return ids;
}

/** Gives an old row with no syncId one, so it can take part. */
async function ensureSyncId(
  entity: RegisteredSyncEntity,
  row: SyncRow,
): Promise<string> {
  if (entity.singleton) return singletonSyncId(entity.type);
  if (typeof row.syncId === "string" && row.syncId) {
    return wireId(row[entity.userColumn], row.syncId);
  }
  const syncId = crypto.randomUUID();
  const table = tableOf(entity);
  await db().update(table).set({ syncId }).where(eq(table.id, row.id));
  row.syncId = syncId;
  return syncId;
}

export interface Resolvers {
  resolveSyncId: ResolveSyncId;
  resolveId: ResolveId;
}

/**
 * Id and syncId lookups for references, scoped to rows the user owns. A core
 * entity can widen that (a credential shared with the user is a valid
 * reference target on the server).
 */
export function createResolvers(
  userId: string,
  onMissing?: (entityType: string, syncId: string) => void,
): Resolvers {
  const allowed = async (
    entityType: string,
    ownerId: unknown,
    id: number,
  ): Promise<boolean> => {
    if (ownerId === userId) return true;
    const canReference = getEntity(entityType)?.canReference;
    return canReference ? canReference(userId, String(ownerId), id) : false;
  };

  return {
    resolveSyncId: async (entityType, id) => {
      const target = getEntity(entityType);
      if (!target?.table || target.singleton) return null;
      const table = tableOf(target);
      const [row] = await db()
        .select({ syncId: table.syncId, owner: ownerColumn(target) })
        .from(table)
        .where(eq(table.id, id))
        .limit(1);
      if (!row || !(await allowed(entityType, row.owner, id))) return null;
      return row.syncId ? wireId(row.owner, row.syncId) : null;
    },
    resolveId: async (entityType, syncId) => {
      const target = getEntity(entityType);
      if (!target?.table || target.singleton) {
        onMissing?.(entityType, syncId);
        return null;
      }
      const table = tableOf(target);
      const rows = await db()
        .select({ id: table.id, owner: ownerColumn(target) })
        .from(table)
        .where(inArray(table.syncId, storedIds(userId, [syncId])));
      const own = rows.find((row) => row.owner === userId);
      if (own) return own.id;
      for (const row of rows) {
        if (await allowed(entityType, row.owner, row.id)) return row.id;
      }
      onMissing?.(entityType, syncId);
      return null;
    },
  };
}

/**
 * resolveSyncId for a pass over all of a user's rows: the ids of their own
 * rows are read once per entity, and any other id is looked up once.
 */
function rememberSyncIds(
  userId: string,
  resolveSyncId: ResolveSyncId,
): ResolveSyncId {
  const own = new Map<string, Promise<Map<number, string>>>();
  const others = new Map<string, Promise<string | null>>();
  const listOwn = async (entityType: string) => {
    const target = getEntity(entityType);
    if (!target?.table || target.singleton) return new Map<number, string>();
    const table = tableOf(target);
    const rows = await db()
      .select({ id: table.id, syncId: table.syncId })
      .from(table)
      .where(eq(ownerColumn(target), userId));
    return new Map<number, string>(
      rows
        .filter((row) => row.syncId)
        .map((row) => [row.id, wireId(userId, row.syncId)]),
    );
  };
  return async (entityType, id) => {
    let ids = own.get(entityType);
    if (!ids) own.set(entityType, (ids = listOwn(entityType)));
    const known = (await ids).get(id);
    if (known) return known;
    const key = `${entityType}:${id}`;
    let other = others.get(key);
    if (!other) others.set(key, (other = resolveSyncId(entityType, id)));
    return other;
  };
}

export interface WireRow {
  syncId: string;
  wire: SyncRow;
  hash: string;
}

interface LoadResult {
  rows: Map<string, WireRow>;
  /** Rows that exist but could not be serialized, so must not read as deleted. */
  failed: Set<string>;
}

/** The user's rows of one entity, on the wire and hashed. */
export async function loadWireRows(
  entity: RegisteredSyncEntity,
  userId: string,
  resolvers: Resolvers,
): Promise<LoadResult> {
  const key = await getHashKey();
  const rows = new Map<string, WireRow>();
  const failed = new Set<string>();

  if (entity.load) {
    for (const wire of await entity.load(userId)) {
      const syncId = String(wire.syncId);
      rows.set(syncId, { syncId, wire, hash: hashWire(entity, wire, key) });
    }
    return { rows, failed };
  }

  const dataKey = DataCrypto.getUserDataKey(userId);
  const syncing: SyncRow[] = [];
  for (const stored of await listStoredRows(entity, userId)) {
    if (await rowSyncs(entity, stored)) syncing.push(stored);
  }
  if (syncing.length === 0) return { rows, failed };
  const resolveSyncId = rememberSyncIds(userId, resolvers.resolveSyncId);
  const serialize = await entity.prepareSerialize?.(syncing, userId);
  for (const stored of syncing) {
    const syncId = await ensureSyncId(entity, stored);
    try {
      const plain = decryptFields(entity, stored, dataKey);
      const serialized = await serializeReferences(
        entity,
        plain,
        resolveSyncId,
        serialize,
      );
      const wire = toWire(entity, serialized, syncId);
      rows.set(syncId, { syncId, wire, hash: hashWire(entity, wire, key) });
    } catch (error) {
      syncLogger.warn(`Could not serialize a ${entity.type} sync row`, {
        operation: "sync_serialize",
        entityType: entity.type,
        syncId,
        error: getErrorMessage(error),
      });
      failed.add(syncId);
    }
  }
  return { rows, failed };
}

/** One row on the wire, or null when it is gone or excluded. */
export async function loadWireRow(
  entity: RegisteredSyncEntity,
  userId: string,
  syncId: string,
  resolvers: Resolvers,
): Promise<WireRow | null> {
  if (entity.load) {
    const all = await loadWireRows(entity, userId, resolvers);
    return all.rows.get(syncId) ?? null;
  }
  const stored = await findStoredRow(entity, userId, syncId);
  if (!stored) return null;
  if (!(await rowSyncs(entity, stored))) return null;
  const plain = decryptFields(
    entity,
    stored,
    DataCrypto.getUserDataKey(userId),
  );
  const serialized = await serializeReferences(
    entity,
    plain,
    resolvers.resolveSyncId,
  );
  const wire = toWire(entity, serialized, syncId);
  return { syncId, wire, hash: hashWire(entity, wire, await getHashKey()) };
}

function columnsOf(entity: RegisteredSyncEntity): Set<string> {
  return new Set(Object.keys(getTableColumns(tableOf(entity))));
}

/** The sync id to store a new row under. See account-ids.ts. */
async function freeSyncId(
  entity: RegisteredSyncEntity,
  userId: string,
  syncId: string,
): Promise<string> {
  const table = tableOf(entity);
  if (!isEmbeddedBackend() || isPerUser(getTableName(table))) return syncId;
  const [taken] = await db()
    .select({ id: table.id })
    .from(table)
    .where(eq(table.syncId, syncId))
    .limit(1);
  return taken ? accountId(userId, syncId) : syncId;
}

interface WriteResult {
  id: number | null;
  created: boolean;
  /** What a row made here before said, when this write took it over. */
  replaced?: SyncRow;
  /** What a row this write brought back from the trash said. */
  revived?: WireRow;
}

/** Brings a row back from the trash when the other side has it again. */
async function reviveRow(
  entity: RegisteredSyncEntity,
  userId: string,
  syncId: string,
): Promise<SyncRow | null> {
  const { restoreForSync } = await import("../trash/trash.js");
  if (!(await restoreForSync(userId, entity.type, syncId))) return null;
  const row = await findStoredRow(entity, userId, syncId);
  if (!row?.localOnly) return row;
  // Kept on this device before it was deleted, but the server has it too.
  await db()
    .update(tableOf(entity))
    .set({ localOnly: false })
    .where(locate(entity, userId, syncId));
  return { ...row, localOnly: false };
}

/**
 * Writes an inbound wire row for the user. `extra` is set on top of the
 * inbound fields, for columns this side owns (a shared copy's source).
 */
export async function writeWireRow(
  entity: RegisteredSyncEntity,
  userId: string,
  wire: SyncRow,
  resolvers: Resolvers,
  extra: SyncRow = {},
): Promise<WriteResult> {
  const syncId = String(wire.syncId);
  if (entity.write) {
    await entity.write(userId, wire);
    return { id: null, created: false };
  }
  const table = tableOf(entity);
  let current = await findStoredRow(entity, userId, syncId);
  let revived: WireRow | undefined;
  if (!current && !entity.singleton) {
    current = await reviveRow(entity, userId, syncId);
    if (current) {
      revived =
        (await loadWireRow(entity, userId, syncId, resolvers)) ?? undefined;
    }
  }

  const resolved = await deserializeReferences(
    entity,
    wire,
    resolvers.resolveId,
    current,
    userId,
  );
  const columns = columnsOf(entity);
  const writable = withoutRefusedSecrets(
    entity,
    Object.fromEntries(
      Object.entries({ ...toWritable(entity, resolved), ...extra }).filter(
        ([field]) => columns.has(field),
      ),
    ),
  );
  let where = locate(entity, userId, syncId);
  let target = current;
  let adopted = false;
  let replaced: SyncRow | undefined;
  // A copy of someone else's row never takes over one of the user's own.
  if (!target && !extra.sharedSource) {
    target = await findAdoptableRow(entity, userId, resolved);
    if (target) {
      const own = await ensureSyncId(entity, target);
      replaced = (await loadWireRow(entity, userId, own, resolvers))?.wire;
      // Same row made on both sides: keep it and take the inbound syncId.
      where = eq(table.id, target.id);
      adopted = true;
    }
  }
  const dataKey = DataCrypto.getUserDataKey(userId);
  if (target) {
    const encrypted = encryptFields(
      entity,
      writable,
      dataKey,
      String(target.id),
    );
    if (adopted) encrypted.syncId = await freeSyncId(entity, userId, syncId);
    Object.assign(encrypted, entity.onReplace?.(target, writable));
    if (columns.has("updatedAt")) {
      encrypted.updatedAt = new Date().toISOString();
    }
    await db().update(table).set(encrypted).where(where);
  } else {
    // Secrets are sealed with the row id, so they go in once it has one.
    const secrets: SyncRow = {};
    const insert: SyncRow = { ...writable, [entity.userColumn]: userId };
    for (const field of entity.encryptedFields) {
      if (insert[field] === undefined || insert[field] === null) continue;
      secrets[field] = insert[field];
      insert[field] = "";
    }
    if (columns.has("updatedAt")) insert.updatedAt = new Date().toISOString();
    if (!entity.singleton) {
      insert.syncId = await freeSyncId(entity, userId, syncId);
    }
    if (Object.keys(secrets).length) {
      await insertSealed(
        createCurrentRepositoryContext(),
        table as never,
        insert as never,
        (id) => encryptFields(entity, secrets, dataKey, String(id)) as never,
      );
    } else {
      await db().insert(table).values(insert);
    }
  }

  const written = await findStoredRow(entity, userId, syncId);
  const id = typeof written?.id === "number" ? written.id : null;
  if (entity.afterWrite) {
    await entity.afterWrite({
      id,
      userId,
      wire,
      created: !target,
      resolveId: resolvers.resolveId,
      // A plugin only gets what the SDK promises it.
      ...(entity.owner === CORE_OWNER ? { before: target } : {}),
    });
  }
  return { id, created: !target, replaced, revived };
}

/** Deletes the user's row, through the entity's own remove when it has one. */
export async function deleteStoredRow(
  entity: RegisteredSyncEntity,
  userId: string,
  syncId: string,
  mode: DeleteMode = "trash",
): Promise<boolean> {
  if (entity.erase) {
    await entity.erase(userId, syncId);
    return true;
  }
  const current = await findStoredRow(entity, userId, syncId);
  if (!current) return false;
  if (entity.remove) {
    await entity.remove(current, userId, mode);
  } else {
    await db()
      .delete(tableOf(entity))
      .where(locate(entity, userId, syncId));
  }
  return true;
}
