/**
 * The trash for hosts, credentials and folders. A delete moves the rows here
 * and out of their own tables, a restore puts them back with the same ids.
 * Nothing else reads this table.
 */

import {
  createCurrentRepositoryContext,
  createCurrentTrashRepository,
  getCurrentSettingValue,
} from "../database/repositories/factory.js";
import type {
  TrashKind,
  TrashRecord,
  TrashSummary,
} from "../database/repositories/trash-repository.js";
import { sshLogger } from "../logging/logger.js";
import { pluginEvents, TOPICS } from "../plugins/events.js";
import { getErrorMessage } from "../utils/error-message.js";
import { selectRows, type RawRow } from "./raw-rows.js";
import { restoreRows, type TrashNote } from "./restore.js";
import {
  CREDENTIALS,
  FOLDERS,
  HOSTS,
  snapshotRows,
  type TrashPayload,
} from "./snapshot.js";

export const TRASH_DAYS_SETTING = "trash_days";
export const DEFAULT_TRASH_DAYS = 30;
export const MAX_TRASH_DAYS = 365;

/**
 * trash: kept for the days the admin set. forGood: a person asked for it to be
 * gone, everywhere it syncs. drop: a sync or cleanup removes a copy.
 */
export type DeleteMode = "trash" | "forGood" | "drop";

export interface DeleteOptions {
  mode?: DeleteMode;
  /** Who deleted it, when that is not the owner. */
  deletedBy?: string;
}

const TABLES: Record<TrashKind, string> = {
  host: HOSTS,
  credential: CREDENTIALS,
  folder: FOLDERS,
};

const ENTITY_KINDS: Record<string, TrashKind> = {
  hosts: "host",
  sshCredentials: "credential",
  sshFolders: "folder",
};

/** How long deleted things are kept. 0 is off. */
export function trashDays(): number {
  try {
    const stored = getCurrentSettingValue(TRASH_DAYS_SETTING);
    if (stored === null || stored === "") return DEFAULT_TRASH_DAYS;
    const days = Number(stored);
    return Number.isInteger(days) && days >= 0 && days <= MAX_TRASH_DAYS
      ? days
      : DEFAULT_TRASH_DAYS;
  } catch {
    return DEFAULT_TRASH_DAYS;
  }
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value ? value : null;

function describe(kind: TrashKind, row: RawRow) {
  const recordId = Number(row.id);
  if (kind === "host") {
    return {
      recordId,
      syncId: text(row.sync_id),
      name: text(row.name) ?? text(row.ip) ?? String(row.id),
      detail: text(row.ip),
      folder: text(row.folder),
    };
  }
  return {
    recordId,
    syncId: text(row.sync_id),
    name: text(row.name) ?? String(row.id),
    detail: kind === "credential" ? text(row.username) : null,
    folder: kind === "credential" ? text(row.folder) : null,
  };
}

/** A copy of what someone else owns is not this user's to keep. */
function keepable(row: RawRow): boolean {
  return row.shared_source === null || row.shared_source === undefined;
}

/** Remembers that a record is gone for good, for the other synced devices. */
async function notePurge(
  userId: string,
  kind: TrashKind,
  syncId: string | null,
): Promise<void> {
  if (!syncId) return;
  await createCurrentTrashRepository().add({
    userId,
    kind,
    state: "purge",
    syncId,
    name: "",
    deletedAt: new Date().toISOString(),
  });
}

/**
 * Puts records in the trash. Call right before deleting them, and undo it with
 * the returned function when that delete fails. Answers the new items by
 * record id, empty when the trash is off or the delete is for good.
 */
export async function moveToTrash(
  userId: string,
  kind: TrashKind,
  recordIds: number[],
  options: DeleteOptions & {
    parentId?: number;
    amend?: (recordId: number, payload: TrashPayload) => void;
  } = {},
): Promise<{ items: Map<number, number>; undo: () => Promise<void> }> {
  const items = new Map<number, number>();
  const repository = createCurrentTrashRepository();
  const undo = async () => {
    await repository.remove([...items.values()]);
  };
  const mode = options.mode ?? "trash";
  if (recordIds.length === 0 || mode === "drop") return { items, undo };

  const context = createCurrentRepositoryContext();
  if (mode === "forGood" || trashDays() === 0) {
    if (mode === "forGood") {
      for (const row of await selectRows(
        context,
        TABLES[kind],
        "id",
        recordIds,
      )) {
        if (keepable(row) && !row.local_only) {
          await notePurge(userId, kind, text(row.sync_id));
        }
      }
    }
    return { items, undo };
  }

  const deletedAt = new Date().toISOString();
  const snapshots = await snapshotRows(context, TABLES[kind], recordIds);
  try {
    for (const [recordId, payload] of snapshots) {
      const row = payload.rows[0].row;
      if (!keepable(row)) continue;
      options.amend?.(recordId, payload);
      items.set(
        recordId,
        await repository.add({
          userId,
          kind,
          parentId: options.parentId ?? null,
          ...describe(kind, row),
          deletedBy: options.deletedBy ?? null,
          deletedAt,
          payload: JSON.stringify(payload),
        }),
      );
    }
  } catch (error) {
    await undo();
    throw error;
  }
  return { items, undo };
}

/**
 * A folder in the trash, with its subfolders. It may have had no row of its
 * own. rowOnly takes just the one row, for a sync that sends each by itself.
 */
export async function folderToTrash(
  userId: string,
  name: string,
  options: DeleteOptions & { rowOnly?: boolean } = {},
): Promise<number | null> {
  const mode = options.mode ?? "trash";
  const context = createCurrentRepositoryContext();
  const prefix = `${name} / `;
  const inFolder = (value: unknown) =>
    value === name ||
    (!options.rowOnly && typeof value === "string" && value.startsWith(prefix));
  const rows = (await selectRows(context, FOLDERS, "user_id", [userId])).filter(
    (row) => inFolder(row.name),
  );

  if (mode === "forGood") {
    for (const row of rows) {
      if (!row.local_only) {
        await notePurge(userId, "folder", text(row.sync_id));
      }
    }
  }
  if (mode !== "trash" || trashDays() === 0) return null;

  const snapshots = await snapshotRows(
    context,
    FOLDERS,
    rows.map((row) => Number(row.id)),
  );
  const own = rows.find((row) => row.name === name);
  const id = await createCurrentTrashRepository().add({
    userId,
    kind: "folder",
    recordId: own ? Number(own.id) : null,
    syncId: own ? text(own.sync_id) : null,
    name,
    deletedBy: options.deletedBy ?? null,
    deletedAt: new Date().toISOString(),
    payload: JSON.stringify([...snapshots.values()]),
  });
  return id;
}

export interface TrashEntry {
  id: number;
  kind: TrashKind;
  name: string;
  detail: string | null;
  folder: string | null;
  deletedBy: string | null;
  deletedAt: string;
  /** Null when the trash was turned off after this was deleted. */
  expiresAt: string | null;
  hosts?: number;
}

function expiry(deletedAt: string, days: number): string | null {
  const at = Date.parse(deletedAt);
  return days > 0 && Number.isFinite(at)
    ? new Date(at + days * 86_400_000).toISOString()
    : null;
}

export async function listTrash(
  userId: string,
  kinds: TrashKind[],
): Promise<TrashEntry[]> {
  const rows = await createCurrentTrashRepository().list(userId);
  const days = trashDays();
  const children = new Map<number, number>();
  for (const row of rows) {
    if (row.parentId === null) continue;
    children.set(row.parentId, (children.get(row.parentId) ?? 0) + 1);
  }
  return rows
    .filter(
      (row) => row.parentId === null && kinds.includes(row.kind as TrashKind),
    )
    .map((row) => ({
      id: row.id,
      kind: row.kind as TrashKind,
      name: row.name,
      detail: row.detail,
      folder: row.folder,
      deletedBy: row.deletedBy,
      deletedAt: row.deletedAt,
      expiresAt: expiry(row.deletedAt, days),
      ...(row.kind === "folder" ? { hosts: children.get(row.id) ?? 0 } : {}),
    }));
}

export interface RestoreResult {
  kind: TrashKind;
  name: string;
  recordId: number | null;
  hosts: number[];
  notes: TrashNote[];
}

function payloadsOf(item: TrashRecord): TrashPayload[] {
  if (!item.payload) return [];
  const parsed = JSON.parse(item.payload) as TrashPayload | TrashPayload[];
  return Array.isArray(parsed) ? parsed : [parsed];
}

/** A row that is still there needs no restore: the delete never finished. */
async function missingOnly(
  userId: string,
  payloads: TrashPayload[],
): Promise<TrashPayload[]> {
  const context = createCurrentRepositoryContext();
  const out: TrashPayload[] = [];
  for (const payload of payloads) {
    const { table, row } = payload.rows[0];
    const [live] = await selectRows(context, table, "id", [row.id]);
    if (
      live &&
      String(live.user_id) === userId &&
      (live.sync_id ?? null) === (row.sync_id ?? null)
    ) {
      continue;
    }
    out.push(payload);
  }
  return out;
}

/**
 * A folder of the same name made since then keeps its own look: the trashed
 * row and its defaults stay out, the hosts join the new one. So does a folder
 * that sync brought back under another name.
 */
async function withoutTakenFolders(
  userId: string,
  payloads: TrashPayload[],
): Promise<TrashPayload[]> {
  const live = await selectRows(
    createCurrentRepositoryContext(),
    FOLDERS,
    "user_id",
    [userId],
  );
  const names = new Set(live.map((row) => row.name));
  const syncIds = new Set(live.map((row) => row.sync_id));
  return payloads.filter(({ rows: [{ table, row }] }) => {
    if (table !== FOLDERS) return true;
    return (
      !names.has(row.name) && !(row.sync_id != null && syncIds.has(row.sync_id))
    );
  });
}

async function folderWasGone(
  userId: string,
  hosts: RawRow[],
): Promise<boolean> {
  const wanted = hosts
    .map((row) => text(row.folder))
    .filter((folder): folder is string => folder !== null);
  if (wanted.length === 0) return false;
  const context = createCurrentRepositoryContext();
  const present = new Set<string>();
  const add = (value: unknown) => {
    // Every folder above one that exists exists too.
    const parts = String(value ?? "").split(" / ");
    for (let i = 1; i <= parts.length; i += 1) {
      present.add(parts.slice(0, i).join(" / "));
    }
  };
  for (const row of await selectRows(context, FOLDERS, "user_id", [userId])) {
    add(row.name);
  }
  for (const row of await selectRows(context, HOSTS, "user_id", [userId])) {
    add(row.folder);
  }
  return wanted.some((folder) => !present.has(folder));
}

async function afterRestore(
  userId: string,
  payloads: TrashPayload[],
): Promise<void> {
  const hostIds = new Set<number>();
  const credentialIds: number[] = [];
  for (const payload of payloads) {
    const { table, row } = payload.rows[0];
    if (table === HOSTS) hostIds.add(Number(row.id));
    if (table === CREDENTIALS) credentialIds.push(Number(row.id));
    for (const login of payload.logins ?? []) hostIds.add(login.hostId);
  }
  try {
    const { SharedHostSecretsManager } =
      await import("../rbac/shared-host-secrets-manager.js");
    const { SharedCredentialSecretsManager } =
      await import("../rbac/shared-credential-secrets-manager.js");
    for (const id of credentialIds) {
      await SharedCredentialSecretsManager.getInstance().resyncCredential(
        id,
        userId,
      );
    }
    for (const id of hostIds) {
      await SharedHostSecretsManager.getInstance().resyncHost(id);
    }
  } catch (error) {
    sshLogger.warn("Could not refresh the shares of a restored item", {
      operation: "trash_restore_shares",
      userId,
      error: getErrorMessage(error),
    });
  }
  for (const payload of payloads) {
    const { table, row } = payload.rows[0];
    if (table !== HOSTS) continue;
    pluginEvents.emit(TOPICS.hostCreated, { hostId: Number(row.id), userId });
  }
}

/** Serializes restores and purges of one user, so an item goes one way only. */
const running = new Map<string, Promise<unknown>>();

function oneAtATime<T>(userId: string, work: () => Promise<T>): Promise<T> {
  const next = (running.get(userId) ?? Promise.resolve()).then(work, work);
  running.set(userId, next);
  const done = () => {
    if (running.get(userId) === next) running.delete(userId);
  };
  next.then(done, done);
  return next;
}

async function restoreItem(
  userId: string,
  item: TrashRecord,
  children: TrashRecord[],
): Promise<RestoreResult> {
  const context = createCurrentRepositoryContext();
  const payloads = await missingOnly(
    userId,
    await withoutTakenFolders(userId, [
      ...payloadsOf(item),
      ...children.flatMap(payloadsOf),
    ]),
  );
  const hostRows = payloads
    .map((payload) => payload.rows[0])
    .filter(({ table }) => table === HOSTS)
    .map(({ row }) => row);
  const gone = item.kind === "host" && (await folderWasGone(userId, hostRows));
  const notes = await restoreRows(context, payloads);
  if (gone) notes.add("folder");
  await createCurrentTrashRepository().remove([item.id]);
  await afterRestore(userId, payloads);
  return {
    kind: item.kind as TrashKind,
    name: item.name,
    recordId: item.recordId,
    hosts: hostRows.map((row) => Number(row.id)),
    notes: [...notes],
  };
}

/**
 * Hosts of a trashed folder without the ones sync brought back on their own.
 * Those stay in the trash as items of their own, with their older version.
 */
async function withoutLiving(
  userId: string,
  children: TrashRecord[],
): Promise<TrashRecord[]> {
  const context = createCurrentRepositoryContext();
  const living = new Set<number>();
  for (const child of children) {
    const root = payloadsOf(child)[0]?.rows[0];
    if (!root || typeof root.row.sync_id !== "string") continue;
    const { table, row } = root;
    const [live] = await selectRows(context, table, "sync_id", [row.sync_id]);
    if (live && String(live.user_id) === userId && live.id !== row.id) {
      living.add(child.id);
    }
  }
  await createCurrentTrashRepository().setParent([...living], null);
  return children.filter((child) => !living.has(child.id));
}

/** Null when the item is not in this user's trash. */
export function restoreFromTrash(
  userId: string,
  id: number,
  kinds: TrashKind[],
): Promise<RestoreResult | null> {
  return oneAtATime(userId, async () => {
    const repository = createCurrentTrashRepository();
    const item = await repository.find(userId, id);
    if (!item || !kinds.includes(item.kind as TrashKind)) return null;
    const children = await repository.listChildren(item.id);
    return restoreItem(userId, item, await withoutLiving(userId, children));
  });
}

/**
 * A synced create of something in the trash is a restore made on another
 * device: bring back what the wire does not carry first.
 */
export function restoreForSync(
  userId: string,
  entityType: string,
  syncId: string,
): Promise<boolean> {
  const kind = ENTITY_KINDS[entityType];
  if (!kind) return Promise.resolve(false);
  return oneAtATime(userId, async () => {
    const repository = createCurrentTrashRepository();
    // It lives again, so nobody has to drop their copy anymore.
    await repository.forgetPurge(userId, kind, syncId);
    const item = await repository.findBySyncId(userId, kind, syncId);
    if (!item) return false;
    try {
      // The hosts of a folder come with their own writes.
      const children = await repository.listChildren(item.id);
      await repository.setParent(
        children.map((child) => child.id),
        null,
      );
      await restoreItem(userId, item, []);
      return true;
    } catch (error) {
      sshLogger.warn("Could not restore a synced item from the trash", {
        operation: "trash_restore_sync",
        userId,
        entityType,
        error: getErrorMessage(error),
      });
      return false;
    }
  });
}

/** Deletes items for good. Answers what went, for the audit log. */
export function purgeTrash(
  userId: string,
  kinds: TrashKind[],
  ids?: number[],
): Promise<TrashSummary[]> {
  return oneAtATime(userId, async () => {
    const repository = createCurrentTrashRepository();
    const all = await repository.list(userId);
    const wanted = ids ? new Set(ids) : null;
    const items = all.filter(
      (row) =>
        row.parentId === null &&
        kinds.includes(row.kind as TrashKind) &&
        (wanted === null || wanted.has(row.id)),
    );
    const going = new Set(items.map((item) => item.id));
    for (const row of all) {
      if (going.has(row.id) || going.has(row.parentId ?? -1)) {
        await notePurge(userId, row.kind as TrashKind, row.syncId);
      }
    }
    await repository.remove([...going]);
    return items;
  });
}

/** Everything a user had in the trash, for an account that goes away. */
export async function clearTrash(userId: string): Promise<void> {
  await createCurrentTrashRepository().deleteByUserId(userId);
}

/** Drops what has been kept long enough, or all of it once the trash is off. */
export async function expireTrash(now = Date.now()): Promise<TrashSummary[]> {
  const repository = createCurrentTrashRepository();
  await repository.dropPurgesBefore(
    new Date(now - MAX_TRASH_DAYS * 86_400_000).toISOString(),
  );
  const days = trashDays();
  const expired = await repository.listExpired(
    new Date(now - days * 86_400_000).toISOString(),
  );
  if (expired.length === 0) return [];
  await repository.remove(expired.map((item) => item.id));
  return expired;
}

/**
 * Hosts and folders one push deleted, put together the way a folder delete
 * here would have. A desktop sends each of them on its own.
 */
export async function groupPushedFolders(
  userId: string,
  since: string,
): Promise<void> {
  const repository = createCurrentTrashRepository();
  const rows = (await repository.list(userId)).filter(
    (row) => row.parentId === null && row.deletedAt >= since,
  );
  const folders = rows
    .filter((row) => row.kind === "folder")
    .sort((a, b) => a.name.length - b.name.length);
  const tops: TrashSummary[] = [];
  for (const folder of folders) {
    const top = tops.find((other) =>
      folder.name.startsWith(`${other.name} / `),
    );
    if (!top) {
      tops.push(folder);
      continue;
    }
    const [outer, inner] = await Promise.all([
      repository.find(userId, top.id),
      repository.find(userId, folder.id),
    ]);
    if (!outer || !inner) continue;
    await repository.setPayload(
      top.id,
      JSON.stringify([...payloadsOf(outer), ...payloadsOf(inner)]),
    );
    await repository.remove([folder.id]);
  }
  for (const top of tops) {
    await repository.setParent(
      rows
        .filter(
          (row) =>
            row.kind === "host" &&
            (row.folder === top.name ||
              row.folder?.startsWith(`${top.name} / `)),
        )
        .map((row) => row.id),
      top.id,
    );
  }
}

/** Deletes trashed records for good by the ids they sync under. */
export function purgeBySyncIds(
  userId: string,
  refs: Array<{ entityType: string; syncId: string }>,
  options: { note: boolean },
): Promise<void> {
  if (refs.length === 0) return Promise.resolve();
  return oneAtATime(userId, async () => {
    const repository = createCurrentTrashRepository();
    const wanted = new Set(
      refs.map((ref) => `${ref.entityType}:${ref.syncId}`),
    );
    const rows = (await repository.list(userId)).filter((row) =>
      wanted.has(`${entityTypeOf(row.kind as TrashKind)}:${row.syncId}`),
    );
    // A folder's hosts are named on their own, so they outlive the folder.
    for (const row of rows) {
      if (row.kind !== "folder") continue;
      await repository.setParent(
        (await repository.listChildren(row.id)).map((child) => child.id),
        null,
      );
    }
    if (options.note) {
      for (const row of rows) {
        await notePurge(userId, row.kind as TrashKind, row.syncId);
      }
    }
    await repository.remove(rows.map((row) => row.id));
  });
}

export function entityTypeOf(kind: TrashKind): string {
  return Object.entries(ENTITY_KINDS).find(([, value]) => value === kind)![0];
}

export function kindOfEntity(entityType: string): TrashKind | undefined {
  return ENTITY_KINDS[entityType];
}
