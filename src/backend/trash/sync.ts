/**
 * Keeps the trash of a linked desktop and its server in step. Deletes and
 * restores travel as normal deletes and creates. Only "gone for good" needs
 * words of its own, since a record in the trash is already deleted for sync.
 */

import { createCurrentTrashRepository } from "../database/repositories/factory.js";
import type {
  TrashKind,
  TrashSummary,
} from "../database/repositories/trash-repository.js";
import { PermissionManager } from "../rbac/permission-manager.js";
import {
  entityTypeOf,
  kindOfEntity,
  purgeBySyncIds,
  trashDays,
} from "./trash.js";

export interface TrashRef {
  entityType: string;
  syncId: string;
}

export interface TrashAnswer {
  /** How long this server keeps things. 0 is off. */
  days: number;
  purged: TrashRef[];
}

/** What the sync feature gets through ctx.sync.host. */
export interface SyncTrash {
  parse: typeof parseTrashRefs;
  answer: typeof answerTrash;
  prepare: typeof prepareTrash;
}

export const MAX_TRASH_REFS = 1000;

const DELETE_PERMISSION: Record<TrashKind, string> = {
  host: "hosts.delete",
  folder: "hosts.delete",
  credential: "credentials.delete",
};

export function parseTrashRefs(body: unknown): TrashRef[] | null {
  const list = (body as { purge?: unknown } | null | undefined)?.purge ?? [];
  if (!Array.isArray(list) || list.length > MAX_TRASH_REFS) return null;
  const refs: TrashRef[] = [];
  for (const entry of list) {
    const { entityType, syncId } = (entry ?? {}) as Partial<TrashRef>;
    if (typeof entityType !== "string" || typeof syncId !== "string") {
      return null;
    }
    if (!syncId || syncId.length > 191) return null;
    refs.push({ entityType, syncId });
  }
  return refs;
}

function refsOf(rows: TrashSummary[]): TrashRef[] {
  return rows.flatMap(({ kind, syncId }) =>
    syncId ? [{ entityType: entityTypeOf(kind as TrashKind), syncId }] : [],
  );
}

/** Server side: drops what a desktop deleted for good, says what is gone. */
export async function answerTrash(
  userId: string,
  purge: TrashRef[],
): Promise<TrashAnswer> {
  const permissions = PermissionManager.getInstance();
  const mayDelete = new Set<TrashKind>();
  for (const kind of new Set(
    purge.map((ref) => kindOfEntity(ref.entityType)),
  )) {
    if (
      kind &&
      (await permissions.hasPermission(userId, DELETE_PERMISSION[kind]))
    ) {
      mayDelete.add(kind);
    }
  }
  const allowed = purge.filter((ref) => {
    const kind = kindOfEntity(ref.entityType);
    return kind !== undefined && mayDelete.has(kind);
  });
  await purgeBySyncIds(userId, allowed, { note: true });
  const purged = await createCurrentTrashRepository().listPurges(userId);
  return { days: trashDays(), purged: refsOf(purged) };
}

/**
 * Desktop side: what to tell the server, and what to do with its answer. Null
 * when there is nothing to talk about. `synced` says whether the server knew
 * the record, so things that never left this device keep their own rules.
 */
export async function prepareTrash(userId: string): Promise<{
  purge: TrashRef[];
  settle: (
    answer: TrashAnswer | null,
    synced: (ref: TrashRef) => boolean,
  ) => Promise<void>;
} | null> {
  const repository = createCurrentTrashRepository();
  const pending = await repository.listPurges(userId);
  const kept = (await repository.list(userId)).filter((row) => row.syncId);
  if (pending.length === 0 && kept.length === 0) return null;
  const telling = pending.slice(0, MAX_TRASH_REFS);
  return {
    purge: refsOf(telling),
    settle: async (answer, synced) => {
      await repository.remove(telling.map((row) => row.id));
      if (!answer) return;
      const gone = new Set(
        answer.purged.map((ref) => `${ref.entityType}:${ref.syncId}`),
      );
      const cutoff = Date.now() - answer.days * 86_400_000;
      const drop = kept
        .map((row) => ({
          at: Date.parse(row.deletedAt),
          ref: {
            entityType: entityTypeOf(row.kind as TrashKind),
            syncId: row.syncId as string,
          },
        }))
        .filter(
          ({ at, ref }) =>
            gone.has(`${ref.entityType}:${ref.syncId}`) ||
            (at < cutoff && synced(ref)),
        )
        .map(({ ref }) => ref);
      await purgeBySyncIds(userId, drop, { note: false });
    },
  };
}
