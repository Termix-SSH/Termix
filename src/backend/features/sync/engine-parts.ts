/** Types, limits and helpers of the sync engine. */

import type {
  SyncEntityInfo,
  SyncLinkInfo,
  SyncLinkPatch,
  SyncPushOp,
  SyncRow,
} from "@termix-ssh/plugin-sdk/backend";

export interface RemoteChange {
  seq: number;
  entityType: string;
  syncId: string;
  revision: number;
  deleted: boolean;
  row: SyncRow | null;
}

export interface ChangesPage {
  changes: RemoteChange[];
  nextCursor: number;
  hasMore: boolean;
  entityTypes: Array<{
    type: string;
    owner: string;
    order: number;
    readOnly: boolean;
  }>;
}

export const MAX_BATCH_OPS = 200;
export const MAX_BATCH_BYTES = 1_000_000;
export const MAX_PAGES = 500;
export const SAFETY_INTERVAL_MS = 5 * 60_000;
export const REFRESH_CHECK_MS = 24 * 60 * 60_000;
export const DELETED_HASH = "deleted";
/** How often a pass reads the whole feed to drop rows the server lost. */
export const FULL_CHECK_MS = 6 * 60 * 60_000;

export interface EngineState {
  running: boolean;
  /** Local changes found in the last pass that the server has not taken. */
  pending: number;
  /** Entity types the server runs, from the last pull. */
  serverTypes: Array<{ type: string; owner: string; readOnly: boolean }>;
  lastPassAt: string | null;
}

/** Reads and changes the one link an engine syncs. */
export interface LinkAccess {
  get: () => Promise<SyncLinkInfo | null>;
  update: (patch: SyncLinkPatch) => Promise<SyncLinkInfo | null>;
}

export interface EngineLog {
  warn: (message: string, meta?: unknown) => void;
}

/** An entity this device could sync: registered here, and on the server. */
export function syncable(
  entity: SyncEntityInfo,
  link: SyncLinkInfo,
  serverTypes: Set<string> | null,
): boolean {
  if (link.disabledTypes.includes(entity.type)) return false;
  if (serverTypes && !serverTypes.has(entity.type)) return false;
  return true;
}

/** Splits a push into batches the server accepts. */
export function* batches(ops: SyncPushOp[]): Generator<SyncPushOp[]> {
  let batch: SyncPushOp[] = [];
  let bytes = 0;
  for (const op of ops) {
    const size = JSON.stringify(op).length;
    if (
      batch.length > 0 &&
      (batch.length >= MAX_BATCH_OPS || bytes + size > MAX_BATCH_BYTES)
    ) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    batch.push(op);
    bytes += size;
  }
  if (batch.length > 0) yield batch;
}
