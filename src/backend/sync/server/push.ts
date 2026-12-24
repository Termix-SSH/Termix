/**
 * Applying a desktop's pushed changes on the server.
 *
 * Each op names the revision its sender last saw. If the server has moved on
 * since, the op is a conflict and the server's version is sent back instead
 * of being overwritten. Every op gets its own result, so one bad row never
 * holds up the rest of the batch.
 */

import type { SyncRow } from "../../plugins/sdk/backend.js";
import { getEntity, rowSyncs } from "../../plugins/sync-registry.js";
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
  loadWireRow,
  writeWireRow,
} from "../store.js";
import { allocateSeq, getRecord, putRecord, recordKey } from "../records.js";
import { orderSelfReferences, unheldFields } from "../wire.js";
import { notifyListeners, reconcileUser } from "./feed.js";
import { groupPushedFolders } from "../../trash/trash.js";
import { markWrittenBy } from "./sharing.js";
import { getErrorMessage } from "../../utils/error-message.js";

export interface PushOp {
  entityType: string;
  syncId: string;
  baseRevision: number;
  op: "upsert" | "delete";
  row?: SyncRow;
}

type PushResult =
  | { syncId: string; entityType: string; status: "ok"; revision: number }
  | {
      syncId: string;
      entityType: string;
      status: "conflict";
      revision: number;
      deleted: boolean;
      row: SyncRow | null;
    }
  | {
      syncId: string;
      entityType: string;
      status: "rejected";
      reason: string;
    };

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

/** Call inside withUserLock. */
export async function applyPush(
  userId: string,
  ops: PushOp[],
): Promise<PushResult[]> {
  const { wire } = await reconcileUser(userId, { force: true });
  const startedAt = new Date().toISOString();
  const permissions = PermissionManager.getInstance();
  let missed = false;
  const resolvers = createResolvers(userId, () => {
    missed = true;
  });
  const results = new Map<string, PushResult>();
  // Only the first op for a row is applied; repeats in the batch are duplicates.
  const firstOp = new Map<string, PushOp>();
  // Rows written before something they point at, for a second pass.
  const retry: PushOp[] = [];

  for (const op of orderOps(ops)) {
    const key = recordKey(op.entityType, op.syncId);
    const base = { syncId: op.syncId, entityType: op.entityType };
    if (firstOp.has(key)) continue;
    firstOp.set(key, op);
    const entity = getEntity(op.entityType);
    if (!entity) {
      results.set(key, { ...base, status: "rejected", reason: "unknown_type" });
      continue;
    }
    if (entity.readOnly) {
      results.set(key, { ...base, status: "rejected", reason: "read_only" });
      continue;
    }

    const record = await getRecord(userId, op.entityType, op.syncId);
    const currentRevision = record?.revision ?? 0;
    if (op.baseRevision !== currentRevision) {
      const row = record?.deleted ? null : (wire.get(key) ?? null);
      // A live record with no row failed to serialize; a conflict without a
      // row would read as a delete on the desktop.
      if (record && !record.deleted && !row) {
        results.set(key, {
          ...base,
          status: "rejected",
          reason: "unavailable",
        });
        continue;
      }
      results.set(key, {
        ...base,
        status: "conflict",
        revision: currentRevision,
        deleted: !!record?.deleted,
        row,
      });
      continue;
    }

    const exists = !!record && !record.deleted;
    const permission =
      op.op === "delete"
        ? entity.permissions?.delete
        : exists
          ? entity.permissions?.update
          : entity.permissions?.create;
    if (permission && !(await permissions.hasPermission(userId, permission))) {
      results.set(key, { ...base, status: "rejected", reason: "permission" });
      continue;
    }
    if (
      op.entityType === "hosts" &&
      (await hostPushLocked(userId, op.syncId, exists))
    ) {
      results.set(key, { ...base, status: "rejected", reason: "locked" });
      continue;
    }

    try {
      if (op.op === "delete") {
        await deleteStoredRow(entity, userId, op.syncId);
        await putRecord(userId, op.entityType, op.syncId, {
          revision: currentRevision + 1,
          seq: await allocateSeq(),
          hash: null,
          deleted: true,
        });
        wire.delete(key);
        results.set(key, {
          ...base,
          status: "ok",
          revision: currentRevision + 1,
        });
        continue;
      }

      const row = { ...(op.row as SyncRow), syncId: op.syncId };
      if (!(await rowSyncs(entity, row))) {
        results.set(key, { ...base, status: "rejected", reason: "not_synced" });
        continue;
      }
      missed = false;
      await writeWireRow(entity, userId, row, resolvers);
      if (missed) retry.push(op);
      const written = await loadWireRow(entity, userId, op.syncId, resolvers);
      await putRecord(userId, op.entityType, op.syncId, {
        revision: currentRevision + 1,
        seq: await allocateSeq(),
        hash: written?.hash ?? null,
        deleted: false,
      });
      if (written) wire.set(key, written.wire);
      // Part of the push did not take. Answering ok would leave the desktop
      // sure it is in sync while the server holds something else, for good:
      // its next pull skips this revision. Send what the server has instead.
      const unheld =
        written && !missed ? unheldFields(entity, row, written.wire) : [];
      if (written && unheld.length > 0) {
        syncLogger.warn("A pushed sync change was not fully applied", {
          operation: "sync_push",
          userId,
          entityType: op.entityType,
          syncId: op.syncId,
          fields: unheld,
        });
        results.set(key, {
          ...base,
          status: "conflict",
          revision: currentRevision + 1,
          deleted: false,
          row: written.wire,
        });
        continue;
      }
      results.set(key, {
        ...base,
        status: "ok",
        revision: currentRevision + 1,
      });
    } catch (error) {
      const reason = getErrorMessage(error);
      syncLogger.warn("Rejected a pushed sync change", {
        operation: "sync_push",
        userId,
        entityType: op.entityType,
        syncId: op.syncId,
        error: reason,
      });
      results.set(key, {
        ...base,
        status: "rejected",
        reason: `invalid: ${reason}`.slice(0, 500),
      });
    }
  }

  for (const op of retry) {
    const entity = getEntity(op.entityType)!;
    try {
      await writeWireRow(
        entity,
        userId,
        { ...(op.row as SyncRow), syncId: op.syncId },
        resolvers,
      );
      const written = await loadWireRow(entity, userId, op.syncId, resolvers);
      const record = await getRecord(userId, op.entityType, op.syncId);
      if (record && written) {
        await putRecord(userId, op.entityType, op.syncId, {
          revision: record.revision,
          seq: record.seq,
          hash: written.hash,
          deleted: false,
        });
        wire.set(recordKey(op.entityType, op.syncId), written.wire);
      }
    } catch {
      // The first write stands.
    }
  }

  const folderGone = ops.some(
    (op) =>
      op.entityType === "sshFolders" &&
      op.op === "delete" &&
      results.get(recordKey(op.entityType, op.syncId))?.status === "ok",
  );
  if (folderGone) {
    await groupPushedFolders(userId, startedAt).catch(() => undefined);
  }

  // `wire` was updated in place for every applied op, and marking the write
  // moves the feed generation on, so no second full reconcile is needed. Tell
  // this user's other clients, and other users who may share a row.
  if ([...results.values()].some((result) => result.status === "ok")) {
    notifyListeners(userId);
    await markWrittenBy(userId);
  }
  return ops.map((op) => {
    const key = recordKey(op.entityType, op.syncId);
    const result = firstOp.get(key) === op ? results.get(key) : undefined;
    return (
      result ?? {
        syncId: op.syncId,
        entityType: op.entityType,
        status: "rejected",
        reason: "duplicate",
      }
    );
  });
}
