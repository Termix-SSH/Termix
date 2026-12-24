import {
  type TransferPlatform,
  normalizeSftpPath,
  joinPath,
  basename,
} from "./transfer-paths.js";
import type { ClientChannel } from "ssh2";
import { TransferPause } from "./transfer-pause.js";
import {
  type TransferTimings,
  elapsedMs,
  computeTransferMbPerSec,
} from "./transfer-stats.js";
import type { TransferMethodPreference } from "./transfer-routing.js";
import { TransferCancelledError } from "./transfer-errors.js";
import { reportTransferJob } from "./transfer-jobs.js";
import { forgetConfirmed } from "./transfer-confirmed.js";

export type SFTPWrapper = import("ssh2").SFTPWrapper;

export interface SSHSessionLike {
  client: import("ssh2").Client;
  isConnected: boolean;
  lastActive: number;
  activeOperations: number;
  sftp?: SFTPWrapper;
  sftpPending?: Promise<SFTPWrapper>;
  channelOpener: { run: <T>(fn: () => Promise<T>) => Promise<T> };
  userId?: string;
  hostId?: number;
  ip?: string;
  port?: number;
  username?: string;
  transferPlatform?: TransferPlatform;
}

export interface HostTransferDeps {
  sshSessions: Record<string, SSHSessionLike>;
  getSessionSftp: (session: SSHSessionLike) => Promise<SFTPWrapper>;
  execChannel: (
    session: SSHSessionLike,
    command: string,
    callback: (err: Error | undefined, stream: ClientChannel) => void,
  ) => void;
  verifySessionOwnership: (session: SSHSessionLike, userId: string) => boolean;
  openDedicatedTransferSession: (
    browseSessionId: string,
    dedicatedSessionId: string,
    userId: string,
    transferId: string,
    options?: { allowBrowseDisconnected?: boolean },
  ) => Promise<SSHSessionLike>;
  closeDedicatedTransferSession: (sessionId: string) => void;
}

type TransferPhase =
  | "compressing"
  | "transferring"
  | "benchmarking"
  | "verifying"
  | "extracting"
  | "reconnecting";
export type TransferStatus =
  "running" | "success" | "partial" | "error" | "cancelled";
type TransferMethod = "stream" | "tar" | "item_sftp" | "direct_rsync";

export const pauseGates = new Map<string, TransferPause>();

export interface TransferProgress {
  transferId: string;
  status: TransferStatus;
  phase: TransferPhase;
  bytesTransferred?: number;
  totalBytes?: number;
  itemsCompleted?: number;
  totalItems?: number;
  failedPaths?: string[];
  message?: string;
  method?: TransferMethod;
  sourcePaths?: string[];
  destPath?: string;
  userId?: string;
  sourceSessionId?: string;
  destSessionId?: string;
  dedicatedSourceSessionId?: string;
  dedicatedDestSessionId?: string;
  startedAt?: number;
  lastActivityAt?: number;
  reconnectingAt?: number;
  timings?: TransferTimings;
  sourceDeleted?: boolean;
  moveRequested?: boolean;
  methodPreference?: TransferMethodPreference;
  parallelSegmentCount?: number;
  /** Destination paths created or partially written before cancel. */
  destArtifacts?: string[];
  tempArchivePath?: string;
  partialDestRemaining?: boolean;
  cleanupCompleted?: boolean;
  retryable?: boolean;
  integrityVerified?: boolean;
  requestSnapshot?: {
    sourceSessionId: string;
    sourcePaths: string[];
    destSessionId: string;
    destPath: string;
    move?: boolean;
    methodPreference?: TransferMethodPreference;
    parallelSegmentCount?: number;
  };
}

export interface TransferRequest {
  sourceSessionId: string;
  sourcePaths: string[];
  destSessionId: string;
  destPath: string;
  move?: boolean;
  userId: string;
  methodPreference?: TransferMethodPreference;
  /** Explicit parallel lane override; omitted values are tuned automatically. */
  parallelSegmentCount?: number;
}

/** Running transfers, and the last finished ones for their status. */
export const activeTransfers = new Map<string, TransferProgress>();
export const cancelRequestedTransfers = new Set<string>();

/** In-flight pipelined SFTP reads; force-closed when the user cancels. */
export interface ActiveXferControl {
  abort: (err: Error) => void;
  closeResources: () => Promise<void>;
}
export const activeXferControls = new Map<string, ActiveXferControl>();
export const cancelWatchdogs = new Map<string, ReturnType<typeof setTimeout>>();

export function throwIfCancelled(transferId: string): void {
  if (cancelRequestedTransfers.has(transferId)) {
    throw new TransferCancelledError();
  }
}

export function createTransferShouldAbort(transferId: string): () => boolean {
  return () => {
    if (cancelRequestedTransfers.has(transferId)) {
      return true;
    }
    const progress = activeTransfers.get(transferId);
    return progress !== undefined && progress.status !== "running";
  };
}

export function buildStreamTransferTimings(
  transferId: string,
  fileSize: number,
  prepareDestMs?: number,
): TransferTimings {
  const progress = activeTransfers.get(transferId);
  const wallStart = progress?.startedAt ?? Date.now();
  const totalMs = elapsedMs(wallStart);
  const prepare = prepareDestMs ?? progress?.timings?.prepareDestMs ?? 0;
  const verify = progress?.timings?.verifyMs ?? 0;
  const dataMs = Math.max(1, totalMs - prepare - verify);

  return {
    ...progress?.timings,
    prepareDestMs: prepare > 0 ? prepare : undefined,
    transferMs: dataMs,
    transferBytes: fileSize,
    endToEndMbPerSec: computeTransferMbPerSec(fileSize, dataMs),
    totalMs,
  };
}

export function updateTransfer(
  transferId: string,
  patch: Partial<TransferProgress>,
): void {
  const current = activeTransfers.get(transferId);
  if (current) {
    const next: TransferProgress = { ...current, ...patch };
    if (
      patch.bytesTransferred !== undefined &&
      current.totalBytes !== undefined &&
      current.totalBytes > 0
    ) {
      next.bytesTransferred = Math.min(
        patch.bytesTransferred,
        current.totalBytes,
      );
    }
    if (
      patch.bytesTransferred !== undefined &&
      patch.bytesTransferred !== current.bytesTransferred
    ) {
      next.lastActivityAt = Date.now();
    }
    activeTransfers.set(transferId, next);
    reportTransferJob(next);
  }
}

export function trackDestArtifact(transferId: string, path: string): void {
  const normalized = normalizeSftpPath(path);
  const current = activeTransfers.get(transferId);
  if (!current) return;
  const existing = current.destArtifacts ?? [];
  if (existing.includes(normalized)) return;
  updateTransfer(transferId, { destArtifacts: [...existing, normalized] });
}

export function buildCleanupPaths(progress: TransferProgress): string[] {
  const paths = new Set<string>(progress.destArtifacts ?? []);

  if (progress.tempArchivePath) {
    paths.add(normalizeSftpPath(progress.tempArchivePath));
  }

  if (paths.size === 0 && progress.destPath) {
    if (progress.method === "stream") {
      paths.add(normalizeSftpPath(progress.destPath));
    } else if (progress.sourcePaths?.length) {
      for (const sourcePath of progress.sourcePaths) {
        paths.add(
          normalizeSftpPath(joinPath(progress.destPath, basename(sourcePath))),
        );
      }
    }
  }

  return [...paths];
}

function partialDestWasWritten(progress: TransferProgress): boolean {
  return (
    (progress.bytesTransferred ?? 0) > 0 ||
    (progress.itemsCompleted ?? 0) > 0 ||
    (progress.destArtifacts?.length ?? 0) > 0
  );
}

export function failedProgressPatch(
  current: TransferProgress | undefined,
  patch: Partial<TransferProgress>,
): Partial<TransferProgress> {
  const merged = { ...current, ...patch } as TransferProgress;
  const hasPartial = partialDestWasWritten(merged);
  return {
    ...patch,
    partialDestRemaining: hasPartial,
    retryable: hasPartial && !!current?.requestSnapshot,
  };
}

export function cancelledProgressPatch(
  current: TransferProgress | undefined,
  patch: Partial<TransferProgress>,
): Partial<TransferProgress> {
  const merged = { ...current, ...patch } as TransferProgress;
  return {
    ...patch,
    partialDestRemaining: partialDestWasWritten(merged),
  };
}

const KEEP_FINISHED = 200;

function dropOldTransfers(justFinished: string): void {
  for (const [id, { status }] of activeTransfers) {
    if (activeTransfers.size <= KEEP_FINISHED) return;
    if (status === "running" || id === justFinished) continue;
    activeTransfers.delete(id);
    forgetConfirmed(id);
  }
}

export function finalizeTransfer(
  transferId: string,
  patch: Partial<TransferProgress>,
): TransferProgress {
  cancelRequestedTransfers.delete(transferId);
  const watchdog = cancelWatchdogs.get(transferId);
  if (watchdog) {
    clearTimeout(watchdog);
    cancelWatchdogs.delete(transferId);
  }
  const current = activeTransfers.get(transferId);
  const result: TransferProgress = {
    transferId,
    status: "success",
    phase: "transferring",
    ...current,
    ...patch,
  };
  activeTransfers.set(transferId, result);
  dropOldTransfers(transferId);
  // Keep confirmed bytes after an error so Retry can resume safely.
  if (result.status !== "error") forgetConfirmed(transferId);
  reportTransferJob(result);
  return result;
}
