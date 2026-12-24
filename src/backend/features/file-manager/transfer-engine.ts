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
  detectTransferPlatform,
  ensureDestDirectory,
  checkTarAvailable,
  closeTransferSides,
  openTransferSides,
  type TransferReconnectContext,
} from "./transfer-sessions.js";
import {
  transferProfileKey,
  tryAdaptiveDirectTransfer,
} from "./transfer-direct.js";
import { clampParallelSegmentCount } from "./transfer-segment-copy.js";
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
import { deletePathSftp } from "./transfer-sftp-dir.js";
import { runWithoutActor } from "../../plugins/actor.js";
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

async function runTransfer(
  deps: HostTransferDeps,
  transferId: string,
  request: TransferRequest,
): Promise<void> {
  await initializeTransferProfiles();
  const {
    sourceSessionId,
    sourcePaths,
    destSessionId,
    destPath,
    move = false,
    userId,
    methodPreference = "auto",
    parallelSegmentCount,
  } = request;

  const runStart = Date.now();
  const reconnect: TransferReconnectContext = {
    deps,
    userId,
    browseSourceSessionId: sourceSessionId,
    browseDestSessionId: destSessionId,
    dedicatedSourceSessionId: `xfer:${transferId}:src`,
    dedicatedDestSessionId: `xfer:${transferId}:dst`,
    transferId,
  };

  try {
    const sides = await openTransferSides(reconnect);
    const { sourceSession, destSession, sourceSftp } = sides;
    reconnect.profileKey = transferProfileKey(
      sourceSession,
      destSession,
      userId,
    );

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

    for (const path of sourcePaths) {
      try {
        await promisifySftpStat(sourceSftp, path);
      } catch {
        throw new Error(`Source not found: ${path}`);
      }
    }

    if (sourceSessionId === destSessionId) {
      for (const src of sourcePaths) {
        if (pathsOverlap(src, destPath)) {
          throw new Error("Source and destination paths overlap");
        }
      }
    }

    const directResult =
      methodPreference === "auto"
        ? await tryAdaptiveDirectTransfer(
            reconnect,
            sides,
            sourcePaths,
            destPath,
            move,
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
        reconnect,
        sides,
        sourcePaths[0],
        destPath,
        move,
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
        await transferViaTar(reconnect, sides, sourcePaths, destPath, move);
      } else {
        await transferViaItemSftp(
          reconnect,
          sides,
          sourcePaths,
          destPath,
          move,
          destPlatform,
        );
      }
    }

    pluginCtx().log.info(
      `Host transfer completed: ${transferId} (sourcePaths=${sourcePaths.join(", ")}, destPath=${destPath}, move=${move}, totalMs=${elapsedMs(runStart)})`,
    );
    updateTransfer(transferId, {
      timings: {
        ...activeTransfers.get(transferId)?.timings,
        totalMs: elapsedMs(runStart),
      },
    });
  } catch (err) {
    const current = activeTransfers.get(transferId);
    // A cancel that took too long is already recorded.
    if (current?.status !== "running") return;
    const timings = { ...current.timings, totalMs: elapsedMs(runStart) };

    if (err instanceof TransferCancelledError) {
      finalizeTransfer(
        transferId,
        cancelledProgressPatch(current, {
          status: "cancelled",
          message: "Transfer cancelled by user",
          sourceDeleted: false,
          integrityVerified: false,
          timings,
        }),
      );
      pluginCtx().log.info(
        `Host transfer cancelled: ${transferId} (sourcePaths=${sourcePaths.join(", ")}, destPath=${destPath})`,
      );
      return;
    }

    finalizeTransfer(
      transferId,
      failedProgressPatch(current, {
        status: "error",
        message: getErrorMessage(err, "Transfer failed"),
        integrityVerified: false,
        timings,
      }),
    );
    pluginCtx().log.error(
      `${err instanceof TransferStalledError ? "Host transfer stalled" : "Host transfer failed"}: ${transferId} (sourcePaths=${sourcePaths.join(", ")}, destPath=${destPath})`,
      err as Error,
    );
  } finally {
    closeTransferSides(reconnect);
  }
}

export function getTransferStatus(
  transferId: string,
  userId: string,
): TransferProgress | null {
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

  updateTransfer(transferId, {
    status: "running",
    phase: "transferring",
    message: undefined,
    retryable: false,
  });
  // What already arrived is known, so this goes on from there.
  const request = { ...progress.requestSnapshot, userId };
  void runWithoutActor(() => runTransfer(deps, transferId, request));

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
): { transferId: string } {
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

  // The copy outlives this request, so it runs without its actor.
  void runWithoutActor(() => runTransfer(deps, transferId, request));
  return { transferId };
}
