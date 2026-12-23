import {
  type SFTPWrapper,
  type TransferProgress,
  activeTransfers,
  finalizeTransfer,
  buildStreamTransferTimings,
  type HostTransferDeps,
  type SSHSessionLike,
  pauseGates,
  failedProgressPatch,
} from "./transfer-state.js";
import { promisifySftpStat } from "./sftp-promisify.js";
import { confirmedBytes } from "./transfer-confirmed.js";
import { pluginCtx } from "./plugin-ctx.js";

const HUNG_TRANSFER_MS = 90_000;
const HUNG_RECONNECTING_MS = 180_000;

export async function probeDestResumeOffset(
  destSftp: SFTPWrapper,
  destPath: string,
  fileSize: number,
): Promise<number> {
  try {
    const destStat = await promisifySftpStat(destSftp, destPath);
    return Math.min(destStat.size, fileSize);
  } catch {
    return 0;
  }
}

export async function finalizeStreamTransferIfDestAtSize(
  transferId: string,
  destSftp: SFTPWrapper,
  destPath: string,
  expectedSize: number,
  extra: Partial<TransferProgress> = {},
  verify?: () => Promise<void>,
): Promise<boolean> {
  const progress = activeTransfers.get(transferId);
  if (progress?.moveRequested && !progress.sourceDeleted) return false;
  try {
    const destSize = await probeDestResumeOffset(
      destSftp,
      destPath,
      expectedSize,
    );
    if (
      destSize < expectedSize ||
      confirmedBytes(transferId, destPath) < expectedSize
    ) {
      return false;
    }

    await verify?.();

    pluginCtx().log.info(
      `Destination file complete, finalizing transfer: ${transferId} (destSize=${destSize}, expectedSize=${expectedSize})`,
    );

    finalizeTransfer(transferId, {
      status: "success",
      phase: "transferring",
      method: "stream",
      bytesTransferred: expectedSize,
      totalBytes: expectedSize,
      destPath,
      timings: buildStreamTransferTimings(transferId, expectedSize),
      ...extra,
    });
    return true;
  } catch {
    return false;
  }
}

export async function tryFinalizeStreamTransferIfDestComplete(
  deps: HostTransferDeps,
  transferId: string,
  destSession: SSHSessionLike,
  destPath: string,
  expectedSize: number,
  extra: Partial<TransferProgress> = {},
  verify?: () => Promise<void>,
): Promise<boolean> {
  try {
    const destSftp = await deps.getSessionSftp(destSession);
    return finalizeStreamTransferIfDestAtSize(
      transferId,
      destSftp,
      destPath,
      expectedSize,
      extra,
      verify,
    );
  } catch {
    return false;
  }
}

export function checkHungTransfers(): void {
  const now = Date.now();
  for (const [transferId, progress] of activeTransfers) {
    if (progress.status !== "running" || pauseGates.get(transferId)?.waiting)
      continue;

    if (
      !progress.moveRequested &&
      progress.method === "stream" &&
      progress.totalBytes &&
      progress.totalBytes > 0 &&
      progress.bytesTransferred !== undefined &&
      progress.bytesTransferred >= progress.totalBytes
    ) {
      pluginCtx().log.info(
        `Transfer progress at 100%, marking complete: ${transferId} (${progress.bytesTransferred}/${progress.totalBytes})`,
      );
      finalizeTransfer(transferId, {
        status: "success",
        phase: "transferring",
        method: "stream",
        bytesTransferred: progress.totalBytes,
        totalBytes: progress.totalBytes,
        sourcePaths: progress.sourcePaths,
        destPath: progress.destPath,
        moveRequested: progress.moveRequested,
        timings: buildStreamTransferTimings(transferId, progress.totalBytes),
      });
      continue;
    }

    if (progress.phase === "reconnecting") {
      const reconnectStarted =
        progress.reconnectingAt ?? progress.lastActivityAt ?? now;
      if (now - reconnectStarted < HUNG_RECONNECTING_MS) continue;
    }

    const lastActivity = progress.lastActivityAt ?? progress.startedAt ?? now;
    if (now - lastActivity < HUNG_TRANSFER_MS) continue;

    pluginCtx().log.error(
      `Force-finalizing unresponsive transfer: ${transferId} (lastActivityAt=${lastActivity}, bytesTransferred=${progress.bytesTransferred})`,
    );

    finalizeTransfer(
      transferId,
      failedProgressPatch(progress, {
        status: "error",
        phase:
          progress.phase === "reconnecting" ? "transferring" : progress.phase,
        message: "Transfer stopped responding",
        method: progress.method,
        sourcePaths: progress.sourcePaths,
        destPath: progress.destPath,
        bytesTransferred: Math.min(
          progress.bytesTransferred ?? 0,
          progress.totalBytes ?? Number.MAX_SAFE_INTEGER,
        ),
        totalBytes: progress.totalBytes,
        itemsCompleted: progress.itemsCompleted,
        totalItems: progress.totalItems,
        moveRequested: progress.moveRequested,
      }),
    );
  }
}

/** Before marking a stalled stream transfer as failed, verify the destination file size. */
export async function probeHungStreamTransfers(
  deps: HostTransferDeps,
): Promise<void> {
  const now = Date.now();
  for (const [transferId, progress] of activeTransfers) {
    if (
      pauseGates.get(transferId)?.waiting ||
      progress.status !== "running" ||
      progress.method !== "stream"
    ) {
      continue;
    }
    if (!progress.destPath || !progress.totalBytes || !progress.userId) {
      continue;
    }

    const lastActivity = progress.lastActivityAt ?? progress.startedAt ?? now;
    if (now - lastActivity < HUNG_TRANSFER_MS) {
      continue;
    }

    const browseDestId = progress.destSessionId;
    if (!browseDestId) {
      continue;
    }

    const destId = progress.dedicatedDestSessionId ?? `xfer:${transferId}:dst`;
    let destSession = deps.sshSessions[destId];
    if (!destSession?.isConnected) {
      try {
        destSession = await deps.openDedicatedTransferSession(
          browseDestId,
          destId,
          progress.userId,
          transferId,
          { allowBrowseDisconnected: true },
        );
      } catch {
        continue;
      }
    }

    await tryFinalizeStreamTransferIfDestComplete(
      deps,
      transferId,
      destSession,
      progress.destPath,
      progress.totalBytes,
      {
        sourcePaths: progress.sourcePaths,
        moveRequested: progress.moveRequested,
      },
    );
  }
}
