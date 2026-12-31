/** Types, limits and helpers of the sync engine. */

import type {
  SyncEntityInfo,
  SyncLinkInfo,
  SyncLinkPatch,
  SyncPushOp,
  SyncRecordInfo,
  SyncRow,
} from "../../plugins/sdk/backend.js";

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
  /** Types with rows the server could not read. Not sent before 27.1. */
  unread?: string[];
  /** Set by a server restored from a backup older than the cursor sent. */
  restoredTo?: number | null;
}

/** Ends a pass whose link was taken away under it. */
export class SyncStopped extends Error {
  constructor() {
    super("Sync was stopped");
  }
}

/** Why something did not sync. The Sync page has a text for each. */
export type SyncFailure = "not_saved" | "device_unread" | "server_unread";

const MAX_BATCH_OPS = 200;
const MAX_BATCH_BYTES = 1_000_000;
export const MAX_PAGES = 500;
export const SAFETY_INTERVAL_MS = 5 * 60_000;
export const REFRESH_CHECK_MS = 24 * 60 * 60_000;
export const DELETED_HASH = "deleted";
/** On the record of a server row this device did not store. */
export const NOT_HERE_HASH = "not-here";
/** How often a pass reads the whole feed to drop rows the server lost. */
export const FULL_CHECK_MS = 6 * 60 * 60_000;

/** How often a pass reads types again that did not come over whole. */
export const RETRY_MS = 15 * 60_000;

export interface EngineState {
  running: boolean;
  /** Local changes found in the last pass that the server has not taken. */
  pending: number;
  /** Entity types the server runs, from the last pull. */
  serverTypes: Array<{ type: string; owner: string; readOnly: boolean }>;
  lastPassAt: string | null;
  /** Entity types that could not be read in the last pass, and where. */
  failedTypes: Map<string, SyncFailure>;
  /** Names of rows that did not make it here, by record key. */
  failedNames: Map<string, unknown>;
}

/** What to call a row on the Sync page. */
export const nameOf = (row: SyncRow): unknown =>
  row.name ?? row.title ?? row.label ?? row.key ?? row.ip ?? null;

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

/** Whether a row has to go out, now that it has this hash. */
export function needsSending(
  record: SyncRecordInfo | undefined,
  hash: string,
): boolean {
  if (!record) return true;
  if (!record.deleted && record.hash === hash) return false;
  // Unavailable server rows can recover without another local edit.
  return record.errorHash !== hash || record.error === "unavailable";
}

/** Whether this device already has what the server says about a record. */
export function isAppliedHere(
  record: SyncRecordInfo,
  change: RemoteChange,
  /** The server's feed wins even with a lower revision, after a restore. */
  full: boolean,
): boolean {
  if (record.revision === change.revision) {
    // A full check dropped this row while the server could not read it.
    return !record.deleted || change.deleted;
  }
  return !full && record.revision > change.revision;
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
