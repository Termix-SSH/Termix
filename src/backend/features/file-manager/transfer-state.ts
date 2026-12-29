import type { SSHSession } from "./session.js";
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
import { forgetMade, leftSomething } from "./transfer-made.js";

export type SFTPWrapper = import("ssh2").SFTPWrapper;

export interface HostTransferDeps {
  sshSessions: Record<string, SSHSession>;
  getSessionSftp: (session: SSHSession) => Promise<SFTPWrapper>;
  execChannel: (
    session: SSHSession,
    command: string,
    callback: (err: Error | undefined, stream: ClientChannel) => void,
  ) => void;
  verifySessionOwnership: (session: SSHSession, userId: string) => boolean;
  openDedicatedTransferSession: (
    browseSessionId: string,
    dedicatedSessionId: string,
    userId: string,
    transferId: string,
  ) => Promise<SSHSession>;
  closeDedicatedTransferSession: (sessionId: string) => void;
}

type TransferPhase =
  "compressing" | "transferring" | "benchmarking" | "verifying" | "extracting";
type TransferStatus = "running" | "success" | "partial" | "error" | "cancelled";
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
  startedAt?: number;
  lastActivityAt?: number;
  timings?: TransferTimings;
  sourceDeleted?: boolean;
  moveRequested?: boolean;
  methodPreference?: TransferMethodPreference;
  parallelSegmentCount?: number;
  /** A stopped copy left files on the destination. */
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

/** Also throws for one that was given up because the cancel took too long. */
export function throwIfCancelled(transferId: string): void {
  if (createTransferShouldAbort(transferId)())
    throw new TransferCancelledError();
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

/** What a failed copy says. Anything that began can be started again. */
export function failedProgressPatch(
  current: TransferProgress,
  patch: Partial<TransferProgress>,
): Partial<TransferProgress> {
  const began =
    (current.bytesTransferred ?? 0) > 0 || (current.itemsCompleted ?? 0) > 0;
  const left = leftSomething(current.transferId);
  return {
    ...patch,
    partialDestRemaining: left,
    retryable: (began || left) && !!current.requestSnapshot,
  };
}

export function cancelledProgressPatch(
  current: TransferProgress,
  patch: Partial<TransferProgress>,
): Partial<TransferProgress> {
  return { ...patch, partialDestRemaining: leftSomething(current.transferId) };
}

const KEEP_FINISHED = 200;

function dropOldTransfers(justFinished: string): void {
  for (const [id, { status }] of activeTransfers) {
    if (activeTransfers.size <= KEEP_FINISHED) return;
    if (status === "running" || id === justFinished) continue;
    activeTransfers.delete(id);
    forgetConfirmed(id);
    forgetMade(id);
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
  if (result.status === "success" || result.status === "partial")
    forgetMade(transferId);
  reportTransferJob(result);
  return result;
}
