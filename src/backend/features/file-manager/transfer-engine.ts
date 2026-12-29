import { randomUUID } from "node:crypto";
import { runWithoutActor } from "../../plugins/actor.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { pluginCtx } from "./plugin-ctx.js";
import { requestTransferCancel } from "./transfer-cancel.js";
import { forgetConfirmed } from "./transfer-confirmed.js";
import {
  transferProfileKey,
  tryAdaptiveDirectTransfer,
} from "./transfer-direct.js";
import {
  isRecoverableTransferError,
  TransferCancelledError,
  TransferStalledError,
} from "./transfer-errors.js";
import { startTransferJob } from "./transfer-jobs.js";
import { leftSomething, madeBy, removeMade } from "./transfer-made.js";
import {
  transferSingleFile,
  transferViaItemSftp,
  transferViaTar,
  type TransferResult,
} from "./transfer-methods.js";
import {
  dirname,
  isAtOrBelow,
  normalizeSftpPath,
  type TransferPlatform,
} from "./transfer-paths.js";
import { assertNotOntoItself } from "./transfer-place.js";
import {
  chooseArchiveMethod,
  type ArchiveTransferChoice,
  type TransferMethodPreference,
  type TransferScanSummary,
} from "./transfer-routing.js";
import {
  rootsInto,
  scanSource,
  statSource,
  type TransferRoot,
} from "./transfer-scan.js";
import { clampParallelSegmentCount } from "./transfer-segment-copy.js";
import {
  checkTarAvailable,
  closeTransferSides,
  detectTransferPlatform,
  liveSides,
  openTransferSides,
  type TransferReconnectContext,
  type TransferSides,
} from "./transfer-sessions.js";
import { ensureDirectoryTreeSftp } from "./transfer-sftp-dir.js";
import { summarizeScan } from "./transfer-source-scan.js";
import { canStage, type TransferPlan } from "./transfer-stage.js";
import {
  activeTransfers,
  cancelledProgressPatch,
  cancelRequestedTransfers,
  failedProgressPatch,
  finalizeTransfer,
  pauseGates,
  throwIfCancelled,
  updateTransfer,
  type HostTransferDeps,
  type TransferProgress,
  type TransferRequest,
} from "./transfer-state.js";
import { elapsedMs } from "./transfer-stats.js";
import { initializeTransferProfiles } from "./transfer-tuning.js";
import { removeSource, SourceCleanupError } from "./transfer-verify.js";

interface TransferMethodPreview {
  methodPreference: TransferMethodPreference;
  resolvedMethod: "tar" | "item_sftp";
  reasonKey: ArchiveTransferChoice["reason"];
  sourcePlatform: TransferPlatform;
  destPlatform: TransferPlatform;
  sourceHasTar: boolean;
  destHasTar: boolean;
  summary: TransferScanSummary;
}

/** Splits a request into one job per picked item. */
function planRoots(
  { sourcePaths, destPath, sourceSessionId, destSessionId }: TransferRequest,
  singleFile: boolean,
): TransferRoot[] {
  const roots = singleFile
    ? [{ sourcePath: sourcePaths[0], destPath }]
    : rootsInto(sourcePaths, destPath);
  if (new Set(roots.map((root) => root.destPath)).size < roots.length)
    throw new Error("Two of the picked items have the same name");
  for (const root of roots)
    if (
      sourceSessionId === destSessionId &&
      isAtOrBelow(root.destPath, root.sourcePath)
    )
      throw new Error("Source and destination paths overlap");
  return roots;
}

/** Tar can pack several items only when they are in one folder. */
const shareParent = (roots: TransferRoot[]) =>
  new Set(roots.map(({ sourcePath }) => dirname(sourcePath))).size === 1;

/** Everything a copy or its preview has to know before it starts. */
async function planTransfer(
  deps: HostTransferDeps,
  sides: TransferSides,
  request: TransferRequest,
  checkpoint?: () => void,
) {
  const { sourceSession, destSession, sourceSftp, destSftp } = sides;
  const { sourcePaths, destPath, methodPreference = "auto" } = request;
  const hints = [destPath, ...sourcePaths];
  const sourcePlatform = await detectTransferPlatform(
    deps,
    sourceSession,
    hints,
  );
  const destPlatform = await detectTransferPlatform(deps, destSession, hints);
  const singleFile =
    sourcePaths.length === 1 &&
    (await statSource(sourceSftp, sourcePaths[0])).isFile();
  const roots = planRoots(request, singleFile);
  const scan = await scanSource(sourceSftp, roots, checkpoint);
  const summary = await summarizeScan(sourceSftp, scan.entries, checkpoint);
  const stageable = await canStage(destSftp, roots, scan);
  const [sourceHasTar, destHasTar] = [
    await checkTarAvailable(deps, sourceSession),
    await checkTarAvailable(deps, destSession),
  ];
  return {
    roots,
    scan,
    singleFile,
    stageable,
    folder: singleFile ? dirname(destPath) : normalizeSftpPath(destPath),
    preview: {
      ...chooseArchiveMethod(
        methodPreference,
        summary,
        [sourcePlatform, destPlatform],
        sourceHasTar && destHasTar && stageable && shareParent(roots),
      ),
      sourcePlatform,
      destPlatform,
      sourceHasTar,
      destHasTar,
      summary,
    },
  };
}

/** Copies everything, the fastest way first. */
async function copyAll(
  reconnect: TransferReconnectContext,
  request: TransferRequest,
): Promise<{ result: TransferResult; plan: TransferPlan }> {
  const { deps, transferId } = reconnect;
  const checkpoint = () => throwIfCancelled(transferId);
  let sides = await openTransferSides(reconnect);
  reconnect.profileKey = transferProfileKey(
    sides.sourceSession,
    sides.destSession,
    request.userId,
  );
  const { preview, singleFile, stageable, ...parts } = await planTransfer(
    deps,
    sides,
    request,
    checkpoint,
  );
  const plan: TransferPlan = { reconnect, ...parts };
  const made = madeBy(transferId);
  const prepareStart = Date.now();
  const prepareFolder = () =>
    ensureDirectoryTreeSftp(sides.destSftp, plan.folder, new Set(), (path) =>
      made.folders.add(path),
    );
  /** What a way that failed left behind must not stop the next one. */
  const startOver = async () => {
    sides = await liveSides(reconnect, sides);
    await removeMade(sides.destSftp, transferId, "all");
    forgetConfirmed(transferId);
    await prepareFolder();
    updateTransfer(transferId, {
      phase: "transferring",
      bytesTransferred: 0,
      integrityVerified: false,
    });
  };

  await prepareFolder();
  const prepareDestMs = elapsedMs(prepareStart);
  updateTransfer(transferId, { timings: { prepareDestMs } });
  for (const { sourcePath, destPath } of plan.roots)
    await assertNotOntoItself(sides, sourcePath, destPath);
  checkpoint();

  if (stageable && (request.methodPreference ?? "auto") === "auto") {
    const result = await tryAdaptiveDirectTransfer(
      plan,
      sides,
      preview.summary.totalBytes,
    );
    if (result === "failed") await startOver();
    else if (result !== "skipped") return { result, plan };
  }
  if (singleFile)
    return {
      result: await transferSingleFile(
        plan,
        sides,
        prepareDestMs,
        request.parallelSegmentCount,
      ),
      plan,
    };

  const { method, summary } = preview;
  pluginCtx().log.info(
    `Resolved archive transfer method: ${transferId} (methodPreference=${request.methodPreference}, archiveMethod=${method}, fileCount=${summary.fileCount}, totalBytes=${summary.totalBytes}, incompressibleRatio=${summary.incompressibleRatio})`,
  );
  if (method === "tar") {
    try {
      return { result: await transferViaTar(plan, sides), plan };
    } catch (error) {
      if (
        error instanceof TransferCancelledError ||
        isRecoverableTransferError(error)
      )
        throw error;
      pluginCtx().log.warn(
        `Tar copy failed, going on file by file: ${transferId} (${getErrorMessage(error)})`,
      );
      await startOver();
    }
  }
  return { result: await transferViaItemSftp(plan, sides), plan };
}

/** Removes what a stopped or failed copy left on the destination. */
async function undo(
  reconnect: TransferReconnectContext,
  what: "parts" | "all",
): Promise<void> {
  const { transferId } = reconnect;
  if (!leftSomething(transferId)) return;
  try {
    const { destSftp } = await openTransferSides(reconnect);
    await removeMade(destSftp, transferId, what);
  } catch (error) {
    pluginCtx().log.warn(
      `Could not clean up after a transfer: ${transferId} (${getErrorMessage(error)})`,
    );
  }
}

/** Parts of a copy whose connection was lost wait this long for a retry. */
const KEEP_PARTS_MS = 6 * 60 * 60 * 1000;

function dropPartsLater(reconnect: TransferReconnectContext): void {
  setTimeout(() => {
    if (activeTransfers.get(reconnect.transferId)?.status !== "error") return;
    void runWithoutActor(() =>
      undo(reconnect, "parts").finally(() => closeTransferSides(reconnect)),
    );
  }, KEEP_PARTS_MS).unref();
}

async function runTransfer(
  deps: HostTransferDeps,
  transferId: string,
  request: TransferRequest,
): Promise<void> {
  await initializeTransferProfiles();
  const { sourceSessionId, sourcePaths, destSessionId, destPath } = request;
  const move = request.move ?? false;
  const runStart = Date.now();
  const about = `${transferId} (sourcePaths=${sourcePaths.join(", ")}, destPath=${destPath}, move=${move})`;
  const reconnect: TransferReconnectContext = {
    deps,
    userId: request.userId,
    browseSourceSessionId: sourceSessionId,
    browseDestSessionId: destSessionId,
    dedicatedSourceSessionId: `xfer:${transferId}:src`,
    dedicatedDestSessionId: `xfer:${transferId}:dst`,
    transferId,
  };
  const timings = () => ({
    ...activeTransfers.get(transferId)?.timings,
    totalMs: elapsedMs(runStart),
  });

  try {
    const { result, plan } = await copyAll(reconnect, request);
    // A source with something in it that was not copied is never removed.
    const sourceDeleted = move && result.status === "success";
    updateTransfer(transferId, { timings: result.timings });
    if (sourceDeleted) await removeSource(reconnect, plan.roots, plan.scan);
    await undo(reconnect, "parts");
    finalizeTransfer(transferId, {
      ...result,
      sourceDeleted,
      timings: timings(),
    });
    pluginCtx().log.info(
      `Host transfer completed: ${about} totalMs=${elapsedMs(runStart)}`,
    );
  } catch (err) {
    const cancelled = err instanceof TransferCancelledError;
    const lost = isRecoverableTransferError(err);
    if (cancelled) await undo(reconnect, "parts");
    else if (lost) dropPartsLater(reconnect);
    else if (!(err instanceof SourceCleanupError)) {
      await undo(reconnect, "all");
      forgetConfirmed(transferId);
    }
    const current = activeTransfers.get(transferId);
    // A cancel that took too long is already recorded.
    if (current?.status !== "running") return;

    if (cancelled) {
      finalizeTransfer(
        transferId,
        cancelledProgressPatch(current, {
          status: "cancelled",
          message: "Transfer cancelled by user",
          sourceDeleted: false,
          integrityVerified: false,
          timings: timings(),
        }),
      );
      pluginCtx().log.info(`Host transfer cancelled: ${about}`);
      return;
    }
    finalizeTransfer(
      transferId,
      failedProgressPatch(current, {
        status: "error",
        message: getErrorMessage(err, "Transfer failed"),
        integrityVerified: false,
        timings: timings(),
      }),
    );
    pluginCtx().log.error(
      `${err instanceof TransferStalledError ? "Host transfer stalled" : "Host transfer failed"}: ${about}`,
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

  const cleanupSessionId = `xfer:cleanup:${transferId}:dst`;
  let result = { removedPaths: [] as string[], failedPaths: [] as string[] };
  if (leftSomething(transferId)) {
    try {
      const destSession = await deps.openDedicatedTransferSession(
        progress.destSessionId,
        cleanupSessionId,
        userId,
        transferId,
      );
      const destSftp = await deps.getSessionSftp(destSession);
      result = await removeMade(destSftp, transferId, "all");
    } finally {
      deps.closeDedicatedTransferSession(cleanupSessionId);
    }
  }
  updateTransfer(transferId, {
    cleanupCompleted: result.failedPaths.length === 0,
  });
  return result;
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
  request: TransferRequest,
): Promise<TransferMethodPreview> {
  const { sourceSessionId, destSessionId, userId } = request;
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

  const sides = {
    sourceSession,
    destSession,
    sourceSftp: await deps.getSessionSftp(sourceSession),
    destSftp: await deps.getSessionSftp(destSession),
  };
  const {
    preview: { method, reason, ...rest },
  } = await planTransfer(deps, sides, request);
  return {
    methodPreference: request.methodPreference ?? "auto",
    resolvedMethod: method,
    reasonKey: reason,
    ...rest,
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
