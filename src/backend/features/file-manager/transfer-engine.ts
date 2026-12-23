import {
  type TransferMethodPreference,
  getArchiveTransferReasonKey,
  type TransferScanSummary,
  resolveArchiveTransferMethod,
} from "./transfer-routing.js";
import { type TransferPlatform, pathsOverlap } from "./transfer-paths.js";
import {
  type HostTransferDeps,
  type TransferRequest,
  updateTransfer,
  throwIfCancelled,
  activeTransfers,
  finalizeTransfer,
  cancelledProgressPatch,
  failedProgressPatch,
  type TransferProgress,
  buildCleanupPaths,
  pauseGates,
  cancelRequestedTransfers,
} from "./transfer-state.js";
import { initializeTransferProfiles } from "./transfer-tuning.js";
import {
  type TransferReconnectMeta,
  detectTransferPlatform,
  ensureDestDirectory,
  checkTarAvailable,
} from "./transfer-sessions.js";
import {
  transferProfileKey,
  tryAdaptiveDirectTransfer,
} from "./transfer-direct.js";
import {
  DEFAULT_PARALLEL_SEGMENT_COUNT,
  clampParallelSegmentCount,
} from "./transfer-segment-copy.js";
import { promisifySftpStat } from "./sftp-promisify.js";
import { elapsedMs } from "./transfer-stats.js";
import {
  transferSingleFile,
  transferViaTar,
  transferViaItemSftp,
} from "./transfer-methods.js";
import { scanSourcePathsForRouting } from "./transfer-source-scan.js";
import { pluginCtx } from "./plugin-ctx.js";
import {
  TransferCancelledError,
  TransferStalledError,
} from "./transfer-errors.js";
import { getErrorMessage } from "../../utils/error-message.js";
import {
  tryFinalizeStreamTransferIfDestComplete,
  checkHungTransfers,
} from "./transfer-hung.js";
import { verifyTransferredFile } from "./transfer-verify.js";
import { deletePathSftp } from "./transfer-sftp-dir.js";
import { runDetached } from "./detached.js";
import { randomUUID } from "crypto";
import { startTransferJob } from "./transfer-jobs.js";
import { requestTransferCancel } from "./transfer-cancel.js";

interface TransferMethodPreview {
  methodPreference: TransferMethodPreference;
  resolvedMethod: "tar" | "item_sftp";
  reasonKey: ReturnType<typeof getArchiveTransferReasonKey>;
  sourcePlatform: TransferPlatform;
  destPlatform: TransferPlatform;
  sourceHasTar: boolean;
  destHasTar: boolean;
  summary: TransferScanSummary;
}
const SMALL_FILE_SYNC_THRESHOLD = 10 * 1024 * 1024;

async function runTransfer(
  deps: HostTransferDeps,
  transferId: string,
  request: TransferRequest,
): Promise<void> {
  await initializeTransferProfiles();
  const {
    sourceSessionId: browseSourceSessionId,
    sourcePaths,
    destSessionId: browseDestSessionId,
    destPath,
    move = false,
    userId,
    methodPreference = "auto",
    parallelSegmentCount: requestParallelSegments,
  } = request;

  const parallelSegmentCount = requestParallelSegments;

  const dedicatedSourceSessionId = `xfer:${transferId}:src`;
  const dedicatedDestSessionId = `xfer:${transferId}:dst`;
  const runStart = Date.now();
  const reconnectMeta: TransferReconnectMeta = {
    userId,
    browseSourceSessionId,
    browseDestSessionId,
    dedicatedSourceSessionId,
    dedicatedDestSessionId,
  };

  try {
    const sourceSession = await deps.openDedicatedTransferSession(
      browseSourceSessionId,
      dedicatedSourceSessionId,
      userId,
      transferId,
    );
    const destSession = await deps.openDedicatedTransferSession(
      browseDestSessionId,
      dedicatedDestSessionId,
      userId,
      transferId,
    );

    reconnectMeta.profileKey = transferProfileKey(
      sourceSession,
      destSession,
      userId,
    );

    sourceSession.lastActive = Date.now();
    destSession.lastActive = Date.now();

    updateTransfer(transferId, {
      parallelSegmentCount:
        parallelSegmentCount ?? DEFAULT_PARALLEL_SEGMENT_COUNT,
      dedicatedSourceSessionId,
      dedicatedDestSessionId,
    });

    const pathHints = [destPath, ...sourcePaths];
    const sourcePlatform = await detectTransferPlatform(
      deps,
      sourceSession,
      pathHints,
    );
    const destPlatform = await detectTransferPlatform(
      deps,
      destSession,
      pathHints,
    );

    const sourceSftp = await deps.getSessionSftp(sourceSession);

    for (const path of sourcePaths) {
      try {
        await promisifySftpStat(sourceSftp, path);
      } catch {
        throw new Error(`Source not found: ${path}`);
      }
    }

    if (browseSourceSessionId === browseDestSessionId) {
      for (const src of sourcePaths) {
        if (pathsOverlap(src, destPath)) {
          throw new Error("Source and destination paths overlap");
        }
      }
    }

    const directResult =
      methodPreference === "auto"
        ? await tryAdaptiveDirectTransfer(
            deps,
            transferId,
            sourceSession,
            destSession,
            sourcePaths,
            destPath,
            move,
            reconnectMeta,
          )
        : null;
    if (directResult) {
      updateTransfer(transferId, {
        timings: {
          ...directResult.timings,
          totalMs: elapsedMs(runStart),
        },
      });
      return;
    }

    let useArchive = sourcePaths.length > 1;

    if (sourcePaths.length === 1) {
      const stats = await promisifySftpStat(sourceSftp, sourcePaths[0]);
      useArchive = stats.isDirectory();
    }

    if (!useArchive) {
      await transferSingleFile(
        deps,
        transferId,
        sourceSession,
        destSession,
        sourcePaths[0],
        destPath,
        move,
        reconnectMeta,
        parallelSegmentCount,
      );
    } else {
      const prepareStart = Date.now();
      await ensureDestDirectory(deps, destSession, destPath);
      updateTransfer(transferId, {
        timings: { prepareDestMs: elapsedMs(prepareStart) },
      });

      const sourceHasTar =
        sourcePlatform === "unix" &&
        (await checkTarAvailable(deps, sourceSession));
      const destHasTar =
        destPlatform === "unix" && (await checkTarAvailable(deps, destSession));

      throwIfCancelled(transferId);
      const scanSummary = await scanSourcePathsForRouting(
        sourceSftp,
        sourcePaths,
        transferId,
      );
      const archiveMethod = resolveArchiveTransferMethod(
        methodPreference,
        scanSummary,
        sourcePlatform,
        destPlatform,
        sourceHasTar,
        destHasTar,
      );

      pluginCtx().log.info(
        `Resolved archive transfer method: ${transferId} (methodPreference=${methodPreference}, archiveMethod=${archiveMethod}, fileCount=${scanSummary.fileCount}, totalBytes=${scanSummary.totalBytes}, incompressibleRatio=${scanSummary.incompressibleRatio})`,
      );

      if (archiveMethod === "tar") {
        await transferViaTar(
          deps,
          transferId,
          sourceSession,
          destSession,
          sourcePaths,
          destPath,
          move,
          reconnectMeta,
        );
      } else {
        await transferViaItemSftp(
          deps,
          transferId,
          sourceSession,
          destSession,
          sourcePaths,
          destPath,
          move,
          destPlatform,
          reconnectMeta,
        );
      }
    }

    pluginCtx().log.info(
      `Host transfer completed: ${transferId} (sourcePaths=${sourcePaths.join(", ")}, destPath=${destPath}, move=${move}, totalMs=${elapsedMs(runStart)})`,
    );
    updateTransfer(transferId, {
      moveRequested: move,
      timings: {
        ...activeTransfers.get(transferId)?.timings,
        totalMs: elapsedMs(runStart),
      },
    });
  } catch (err) {
    if (err instanceof TransferCancelledError) {
      const current = activeTransfers.get(transferId);
      finalizeTransfer(
        transferId,
        cancelledProgressPatch(current, {
          status: "cancelled",
          phase: current?.phase ?? "transferring",
          message: "Transfer cancelled by user",
          method: current?.method,
          sourcePaths,
          destPath,
          bytesTransferred: current?.bytesTransferred,
          totalBytes: current?.totalBytes,
          itemsCompleted: current?.itemsCompleted,
          totalItems: current?.totalItems,
          moveRequested: move,
          sourceDeleted: false,
          integrityVerified: false,
          timings: {
            ...current?.timings,
            totalMs: elapsedMs(runStart),
          },
        }),
      );
      pluginCtx().log.info(
        `Host transfer cancelled: ${transferId} (sourcePaths=${sourcePaths.join(", ")}, destPath=${destPath})`,
      );
      return;
    }

    const current = activeTransfers.get(transferId);
    const message = getErrorMessage(err, "Transfer failed");

    if (
      sourcePaths.length === 1 &&
      current?.method === "stream" &&
      current.destPath &&
      current.totalBytes
    ) {
      try {
        const destSession = await deps.openDedicatedTransferSession(
          browseDestSessionId,
          dedicatedDestSessionId,
          userId,
          transferId,
          { allowBrowseDisconnected: true },
        );
        const finalized = await tryFinalizeStreamTransferIfDestComplete(
          deps,
          transferId,
          destSession,
          current.destPath,
          current.totalBytes,
          {
            sourcePaths,
            moveRequested: move,
            sourceDeleted: current.sourceDeleted,
          },
          () =>
            verifyTransferredFile(
              deps,
              transferId,
              reconnectMeta,
              sourcePaths[0],
              current.destPath!,
            ),
        );
        if (finalized) {
          pluginCtx().log.info(
            `Host transfer succeeded after destination verify: ${transferId} (sourcePaths=${sourcePaths.join(", ")}, destPath=${destPath})`,
          );
          return;
        }
      } catch {
        /* fall through to error */
      }
    }

    finalizeTransfer(
      transferId,
      failedProgressPatch(current, {
        status: "error",
        phase: current?.phase ?? "transferring",
        message,
        method: current?.method,
        sourcePaths,
        destPath,
        bytesTransferred: current?.bytesTransferred,
        totalBytes: current?.totalBytes,
        itemsCompleted: current?.itemsCompleted,
        totalItems: current?.totalItems,
        moveRequested: move,
        integrityVerified: false,
        timings: {
          ...current?.timings,
          totalMs: elapsedMs(runStart),
        },
      }),
    );
    pluginCtx().log.error(
      `${err instanceof TransferStalledError ? "Host transfer stalled" : "Host transfer failed"}: ${transferId} (sourcePaths=${sourcePaths.join(", ")}, destPath=${destPath})`,
      err as Error,
    );
  } finally {
    deps.closeDedicatedTransferSession(dedicatedSourceSessionId);
    deps.closeDedicatedTransferSession(dedicatedDestSessionId);
  }
}

export function getTransferStatus(
  transferId: string,
  userId: string,
): TransferProgress | null {
  checkHungTransfers();
  const progress = activeTransfers.get(transferId);
  if (!progress || progress.userId !== userId) return null;
  return progress;
}

export function listActiveTransfers(userId: string): TransferProgress[] {
  return Array.from(activeTransfers.values()).filter(
    (progress) => progress.userId === userId && progress.status === "running",
  );
}

export async function cleanupCancelledTransfer(
  deps: HostTransferDeps,
  transferId: string,
  userId: string,
): Promise<{ removedPaths: string[]; failedPaths: string[] }> {
  const progress = activeTransfers.get(transferId);
  if (!progress || progress.userId !== userId) {
    throw new Error("Transfer not found");
  }
  if (progress.status !== "cancelled") {
    throw new Error("Transfer is not cancelled");
  }
  if (progress.cleanupCompleted) {
    return { removedPaths: [], failedPaths: [] };
  }
  if (!progress.destSessionId) {
    throw new Error("Transfer has no destination session");
  }

  const pathsToRemove = buildCleanupPaths(progress);
  if (pathsToRemove.length === 0) {
    updateTransfer(transferId, { cleanupCompleted: true });
    return { removedPaths: [], failedPaths: [] };
  }

  const cleanupSessionId = `xfer:cleanup:${transferId}:dst`;
  const removedPaths: string[] = [];
  const failedPaths: string[] = [];

  try {
    const destSession = await deps.openDedicatedTransferSession(
      progress.destSessionId,
      cleanupSessionId,
      userId,
      transferId,
      { allowBrowseDisconnected: true },
    );
    const destSftp = await deps.getSessionSftp(destSession);

    for (const path of pathsToRemove) {
      try {
        await deletePathSftp(destSftp, path);
        removedPaths.push(path);
      } catch {
        failedPaths.push(path);
      }
    }
  } finally {
    deps.closeDedicatedTransferSession(cleanupSessionId);
  }

  updateTransfer(transferId, { cleanupCompleted: true });
  return { removedPaths, failedPaths };
}

export function retryHostTransfer(
  deps: HostTransferDeps,
  transferId: string,
  userId: string,
): boolean {
  const progress = activeTransfers.get(transferId);
  if (
    !progress ||
    progress.userId !== userId ||
    progress.status !== "error" ||
    !progress.retryable ||
    !progress.requestSnapshot
  ) {
    return false;
  }

  void runDetached(async () => {
    if (
      progress.method === "stream" &&
      progress.destPath &&
      progress.totalBytes &&
      progress.destSessionId
    ) {
      const destId =
        progress.dedicatedDestSessionId ?? `xfer:${transferId}:dst`;
      try {
        const destSession = await deps.openDedicatedTransferSession(
          progress.destSessionId,
          destId,
          userId,
          transferId,
          { allowBrowseDisconnected: true },
        );
        const done = await tryFinalizeStreamTransferIfDestComplete(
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
        if (done) {
          return;
        }
      } catch {
        /* destination not ready, restart transfer below */
      }
    }

    const latest = activeTransfers.get(transferId);
    if (!latest || latest.status !== "error" || !latest.requestSnapshot) {
      return;
    }

    updateTransfer(transferId, {
      status: "running",
      phase: "transferring",
      message: undefined,
      retryable: false,
      parallelSegmentCount:
        latest.requestSnapshot?.parallelSegmentCount ??
        latest.parallelSegmentCount,
    });

    await runTransfer(deps, transferId, {
      ...latest.requestSnapshot,
      userId,
      parallelSegmentCount: latest.requestSnapshot.parallelSegmentCount,
    });
  });

  return true;
}

export async function previewArchiveTransferMethod(
  deps: HostTransferDeps,
  request: {
    sourceSessionId: string;
    destSessionId: string;
    sourcePaths: string[];
    destPath: string;
    methodPreference?: TransferMethodPreference;
    userId: string;
  },
): Promise<TransferMethodPreview> {
  const {
    sourceSessionId,
    destSessionId,
    sourcePaths,
    destPath,
    methodPreference = "auto",
    userId,
  } = request;

  const sourceSession = deps.sshSessions[sourceSessionId];
  const destSession = deps.sshSessions[destSessionId];

  if (!sourceSession?.isConnected || !destSession?.isConnected) {
    throw new Error("SSH session not connected");
  }

  if (
    !deps.verifySessionOwnership(sourceSession, userId) ||
    !deps.verifySessionOwnership(destSession, userId)
  ) {
    throw new Error("Session access denied");
  }

  const pathHints = [destPath, ...sourcePaths];
  const sourcePlatform = await detectTransferPlatform(
    deps,
    sourceSession,
    pathHints,
  );
  const destPlatform = await detectTransferPlatform(
    deps,
    destSession,
    pathHints,
  );

  const sourceSftp = await deps.getSessionSftp(sourceSession);
  const scanSummary = await scanSourcePathsForRouting(
    sourceSftp,
    sourcePaths,
    "preview",
  );

  const sourceHasTar =
    sourcePlatform === "unix" && (await checkTarAvailable(deps, sourceSession));
  const destHasTar =
    destPlatform === "unix" && (await checkTarAvailable(deps, destSession));

  const resolvedMethod = resolveArchiveTransferMethod(
    methodPreference,
    scanSummary,
    sourcePlatform,
    destPlatform,
    sourceHasTar,
    destHasTar,
  );

  const reasonKey = getArchiveTransferReasonKey(
    methodPreference,
    resolvedMethod,
    scanSummary,
    sourcePlatform,
    destPlatform,
    sourceHasTar,
    destHasTar,
  );

  return {
    methodPreference,
    resolvedMethod,
    reasonKey,
    sourcePlatform,
    destPlatform,
    sourceHasTar,
    destHasTar,
    summary: scanSummary,
  };
}

export function startHostTransfer(
  deps: HostTransferDeps,
  request: TransferRequest,
): { transferId: string; syncResult?: TransferProgress } {
  const transferId = randomUUID();

  activeTransfers.set(transferId, {
    transferId,
    status: "running",
    phase: "transferring",
    sourcePaths: request.sourcePaths,
    destPath: request.destPath,
    userId: request.userId,
    sourceSessionId: request.sourceSessionId,
    destSessionId: request.destSessionId,
    startedAt: Date.now(),
    moveRequested: request.move ?? false,
    methodPreference: request.methodPreference ?? "auto",
    parallelSegmentCount: clampParallelSegmentCount(
      request.parallelSegmentCount,
    ),
    requestSnapshot: {
      sourceSessionId: request.sourceSessionId,
      sourcePaths: request.sourcePaths,
      destSessionId: request.destSessionId,
      destPath: request.destPath,
      move: request.move,
      methodPreference: request.methodPreference,
      parallelSegmentCount: request.parallelSegmentCount,
    },
  });

  startTransferJob({
    transferId,
    userId: request.userId,
    sourcePaths: request.sourcePaths,
    destPath: request.destPath,
    move: request.move ?? false,
    sourceHostId: deps.sshSessions[request.sourceSessionId]?.hostId,
    destHostId: deps.sshSessions[request.destSessionId]?.hostId,
    setPaused: (paused) => {
      const gate = pauseGates.get(transferId);
      if (!gate || cancelRequestedTransfers.has(transferId)) return false;
      gate.set(paused);
      updateTransfer(transferId, { lastActivityAt: Date.now() });
      return true;
    },
    stop: () => {
      requestTransferCancel(transferId, request.userId);
    },
    retry: () => retryHostTransfer(deps, transferId, request.userId),
    cleanup: async () =>
      (await cleanupCancelledTransfer(deps, transferId, request.userId))
        .failedPaths.length === 0,
  });

  const isSingleSmallFile = request.sourcePaths.length === 1 && !request.move;

  if (isSingleSmallFile) {
    const sourceSession = deps.sshSessions[request.sourceSessionId];
    if (sourceSession?.sftp || sourceSession?.isConnected) {
      void runDetached(async () => {
        try {
          const sftp = await deps.getSessionSftp(sourceSession);
          const stats = await promisifySftpStat(sftp, request.sourcePaths[0]);
          if (stats.isFile() && stats.size <= SMALL_FILE_SYNC_THRESHOLD) {
            await runTransfer(deps, transferId, request);
            return;
          }
        } catch {
          /* fall through to async */
        }
        void runTransfer(deps, transferId, request);
      });
      return { transferId };
    }
  }

  void runDetached(() => runTransfer(deps, transferId, request));
  return { transferId };
}
