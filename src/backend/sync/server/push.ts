/**
 * Applying a desktop's pushed changes on the server.
 *
 * Each op names the revision its sender last saw. If the server has moved on
 * since, the op is a conflict and the server's version is sent back instead
 * of being overwritten. Every op gets its own result, so one bad row never
 * holds up the rest of the batch.
 */

import type { SyncRow } from "../../plugins/sdk/backend.js";
import {
  getEntity,
  rowSyncs,
  type RegisteredSyncEntity,
} from "../../plugins/sync-registry.js";
import { PermissionManager } from "../../rbac/permission-manager.js";
import { syncLogger } from "../../logging/logger.js";
import {
  hasHostLocks,
  hostLock,
  manualCreateBlockedBy,
} from "../../hosts/locks.js";
import { createCurrentHostResolutionRepository } from "../../database/repositories/factory.js";
import {
  createResolvers,
  deleteStoredRow,
  hashOf,
  loadWireRow,
  writeWireRow,
  type Resolvers,
} from "../store.js";
import {
  allocateSeq,
  getRecord,
  putRecord,
  recordKey,
  type SyncRecord,
} from "../records.js";
import { orderSelfReferences, unheldFields } from "../wire.js";
import { notifyListeners, reconcileUser } from "./feed.js";
import { groupPushedFolders } from "../../trash/trash.js";
import { markWrittenBy } from "./sharing.js";
import { breather } from "../../utils/breather.js";
import { getErrorMessage } from "../../utils/error-message.js";

export interface PushOp {
  entityType: string;
  syncId: string;
  baseRevision: number;
  op: "upsert" | "delete";
  row?: SyncRow;
}

export const MAX_PUSH_OPS = 500;

/** A host a plugin manages can't be changed from a desktop either. */
async function hostPushLocked(
  userId: string,
  syncId: string,
  exists: boolean,
): Promise<boolean> {
  if (!hasHostLocks()) return false;
  if (!exists) return manualCreateBlockedBy() !== null;
  const hostId =
    await createCurrentHostResolutionRepository().findHostIdBySyncIdForUser(
      syncId,
      userId,
    );
  return hostId !== null && hostId !== undefined && hostLock(hostId) !== null;
}

function isPushOp(value: unknown): value is PushOp {
  if (!value || typeof value !== "object") return false;
  const op = value as Record<string, unknown>;
  return (
    typeof op.entityType === "string" &&
    typeof op.syncId === "string" &&
    op.syncId.length > 0 &&
    op.syncId.length <= 191 &&
    typeof op.baseRevision === "number" &&
    (op.op === "upsert" || op.op === "delete") &&
    (op.op === "delete" || (!!op.row && typeof op.row === "object"))
  );
}

export function parsePushOps(body: unknown): PushOp[] | null {
  const ops = (body as { ops?: unknown })?.ops;
  if (!Array.isArray(ops) || ops.length > MAX_PUSH_OPS) return null;
  return ops.every(isPushOp) ? ops : null;
}

/** Upserts in dependency order, then deletes in reverse, children first. */
export function orderOps(ops: PushOp[]): PushOp[] {
  const order = (op: PushOp) => getEntity(op.entityType)?.order ?? 1_000_000;
  const upserts = ops
    .filter((op) => op.op === "upsert")
    .sort((a, b) => order(a) - order(b));
  const deletes = ops
    .filter((op) => op.op === "delete")
    .sort((a, b) => order(b) - order(a));

  const orderedUpserts: PushOp[] = [];
  const byType = new Map<string, PushOp[]>();
  for (const op of upserts) {
    const list = byType.get(op.entityType) ?? [];
    list.push(op);
    byType.set(op.entityType, list);
  }
  for (const [type, list] of byType) {
    const entity = getEntity(type);
    if (!entity) {
      orderedUpserts.push(...list);
      continue;
    }
    const bySyncId = new Map(list.map((op) => [op.syncId, op]));
    const rows = orderSelfReferences(
      entity,
      list.map((op) => ({ ...(op.row as SyncRow), syncId: op.syncId })),
    );
    for (const row of rows) {
      orderedUpserts.push(bySyncId.get(row.syncId as string)!);
    }
  }
  return [...orderedUpserts, ...deletes];
}

/** What one push works with. */
interface PushRun {
  userId: string;
  /** Every live row on the wire, kept up to date as ops apply. */
  wire: Map<string, SyncRow>;
  resolvers: Resolvers;
  /** Set when the row just written names something that is not here yet. */
  missed: boolean;
  /** Rows written before something they point at, for a second pass. */
  retry: PushOp[];
}

type Outcome =
  | { status: "ok"; revision: number }
  | {
      status: "conflict";
      revision: number;
      deleted: boolean;
      row: SyncRow | null;
    }
  | { status: "rejected"; reason: string };

type PushResult = Outcome & { syncId: string; entityType: string };

const rejected = (reason: string): Outcome => ({ status: "rejected", reason });

/** The server moved on since the sender last saw the row. */
function movedOn(run: PushRun, op: PushOp, record: SyncRecord | null): Outcome {
  const row = record?.deleted
    ? null
    : (run.wire.get(recordKey(op.entityType, op.syncId)) ?? null);
  // A live record with no row failed to serialize; a conflict without a
  // row would read as a delete on the desktop.
  if (record && !record.deleted && !row) return rejected("unavailable");
  return {
    status: "conflict",
    revision: record?.revision ?? 0,
    deleted: !!record?.deleted,
    row,
  };
}

/** Why the user may not make this change, if so. */
async function refusal(
  entity: RegisteredSyncEntity,
  userId: string,
  op: PushOp,
  exists: boolean,
): Promise<string | null> {
  const action =
    op.op === "delete" ? "delete" : exists ? "update" : ("create" as const);
  const permission = entity.permissions?.[action];
  if (
    permission &&
    !(await PermissionManager.getInstance().hasPermission(userId, permission))
  ) {
    return "permission";
  }
  if (
    op.entityType === "hosts" &&
    (await hostPushLocked(userId, op.syncId, exists))
  ) {
    return "locked";
  }
  return null;
}

async function pushDelete(
  run: PushRun,
  entity: RegisteredSyncEntity,
  op: PushOp,
): Promise<Outcome> {
  await deleteStoredRow(entity, run.userId, op.syncId);
  const revision = await allocateSeq();
  await putRecord(run.userId, op.entityType, op.syncId, {
    revision,
    seq: revision,
    hash: null,
    deleted: true,
  });
  run.wire.delete(recordKey(op.entityType, op.syncId));
  return { status: "ok", revision };
}

async function pushUpsert(
  run: PushRun,
  entity: RegisteredSyncEntity,
  op: PushOp,
): Promise<Outcome> {
  const { userId, resolvers } = run;
  const row = { ...(op.row as SyncRow), syncId: op.syncId };
  if (!(await rowSyncs(entity, row))) return rejected("not_synced");
  run.missed = false;
  await writeWireRow(entity, userId, row, resolvers);
  const { missed } = run;
  if (missed) run.retry.push(op);
  const written = await loadWireRow(entity, userId, op.syncId, resolvers);
  // The server may add to what was sent, such as the host defaults. A later
  // revision than the answer says makes the sender pull the finished row.
  const asSent = written?.hash === (await hashOf(entity, row));
  const revision = await allocateSeq();
  const stored = asSent ? revision : await allocateSeq();
  await putRecord(userId, op.entityType, op.syncId, {
    revision: stored,
    seq: stored,
    hash: written?.hash ?? null,
    deleted: false,
  });
  if (!written) return { status: "ok", revision };
  run.wire.set(recordKey(op.entityType, op.syncId), written.wire);
  // Part of the push did not take. Send what the server has instead, so the
  // user hears of it.
  const unheld = missed ? [] : unheldFields(entity, row, written.wire);
  if (unheld.length === 0) return { status: "ok", revision };
  syncLogger.warn("A pushed sync change was not fully applied", {
    operation: "sync_push",
    userId,
    entityType: op.entityType,
    syncId: op.syncId,
    fields: unheld,
  });
  return {
    status: "conflict",
    revision: stored,
    deleted: false,
    row: written.wire,
  };
}

async function applyOp(run: PushRun, op: PushOp): Promise<Outcome> {
  const entity = getEntity(op.entityType);
  if (!entity) return rejected("unknown_type");
  if (entity.readOnly) return rejected("read_only");

  const record = await getRecord(run.userId, op.entityType, op.syncId);
  const current = record?.revision ?? 0;
  if (op.baseRevision !== current) return movedOn(run, op, record);

  const exists = !!record && !record.deleted;
  const refused = await refusal(entity, run.userId, op, exists);
  if (refused) return rejected(refused);

  try {
    return op.op === "delete"
      ? await pushDelete(run, entity, op)
      : await pushUpsert(run, entity, op);
  } catch (error) {
    const reason = getErrorMessage(error);
    syncLogger.warn("Rejected a pushed sync change", {
      operation: "sync_push",
      userId: run.userId,
      entityType: op.entityType,
      syncId: op.syncId,
      error: reason,
    });
    return rejected(`invalid: ${reason}`.slice(0, 500));
  }
}

/** Writes a row again now that what it points at is there. */
async function applyAgain(run: PushRun, op: PushOp): Promise<void> {
  const { userId, resolvers } = run;
  const entity = getEntity(op.entityType);
  if (!entity) return;
  try {
    await writeWireRow(
      entity,
      userId,
      { ...(op.row as SyncRow), syncId: op.syncId },
      resolvers,
    );
    const written = await loadWireRow(entity, userId, op.syncId, resolvers);
    const record = await getRecord(userId, op.entityType, op.syncId);
    if (!record || !written) return;
    await putRecord(userId, op.entityType, op.syncId, {
      revision: record.revision,
      seq: record.seq,
      hash: written.hash,
      deleted: false,
    });
    run.wire.set(recordKey(op.entityType, op.syncId), written.wire);
  } catch {
    // The first write stands.
  }
}

/** Call inside withUserLock. */
export async function applyPush(
  userId: string,
  ops: PushOp[],
): Promise<PushResult[]> {
  const { wire } = await reconcileUser(userId, { force: true });
  const startedAt = new Date().toISOString();
  const run: PushRun = {
    userId,
    wire,
    resolvers: createResolvers(userId, () => {
      run.missed = true;
    }),
    missed: false,
    retry: [],
  };
  const results = new Map<PushOp, Outcome>();
  // Only the first op for a row is applied; repeats in the batch are duplicates.
  const seen = new Set<string>();
  // A first sync sends thousands of new rows. Others get a turn in between,
  // which is safe as a new row can't undo what they change meanwhile.
  const onlyNew = ops.every(
    ({ op, baseRevision }) => op === "upsert" && baseRevision === 0,
  );
  const breathe = breather();
  for (const op of orderOps(ops)) {
    if (onlyNew) await breathe();
    const key = recordKey(op.entityType, op.syncId);
    if (seen.has(key)) continue;
    seen.add(key);
    results.set(op, await applyOp(run, op));
  }
  for (const op of run.retry) await applyAgain(run, op);

  const applied = [...results].filter(([, { status }]) => status === "ok");
  if (
    applied.some(([op]) => op.entityType === "sshFolders" && op.op === "delete")
  ) {
    await groupPushedFolders(userId, startedAt).catch(() => undefined);
  }

  // `wire` was updated in place for every applied op, and marking the write
  // moves the feed generation on, so no second full reconcile is needed. Tell
  // this user's other clients, and other users who may share a row.
  if (applied.length > 0) {
    notifyListeners(userId);
    await markWrittenBy(userId);
  }
  return ops.map((op) => ({
    syncId: op.syncId,
    entityType: op.entityType,
    ...(results.get(op) ?? rejected("duplicate")),
  }));
}
