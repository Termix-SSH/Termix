import {
  type HostTransferDeps,
  type SSHSessionLike,
  type TransferProgress,
  createTransferShouldAbort,
  updateTransfer,
  throwIfCancelled,
  trackDestArtifact,
  finalizeTransfer,
  buildStreamTransferTimings,
  cancelRequestedTransfers,
  activeTransfers,
  type TransferStatus,
} from "./transfer-state.js";
import {
  type TransferReconnectMeta,
  buildTransferReconnectContext,
  ensureDestParentForFile,
  ensureDestDirectory,
  execCommand,
} from "./transfer-sessions.js";
import {
  promisifySftpStat,
  promisifySftpUnlink,
  promisifySftpChmod,
} from "./sftp-promisify.js";
import { safeResumeOffset } from "./transfer-confirmed.js";
import {
  elapsedMs,
  createEmptyXferStats,
  mergeXferStats,
  buildTransferHopTimings,
} from "./transfer-stats.js";
import { selectTransferTuning, getTransferProfile } from "./transfer-tuning.js";
import { holdPauseGate, transferFileData } from "./transfer-copy-segments.js";
import {
  verifyTransferredFile,
  deleteSourcePathsAfterSuccess,
  cleanupDestItems,
} from "./transfer-verify.js";
import { randomUUID } from "crypto";
import {
  getWorkingDir,
  basename,
  type TransferPlatform,
  dirname,
} from "./transfer-paths.js";
import { shellQuote, escapeSingleQuoted } from "../../../types/shell-quote.js";
import { TransferCancelledError } from "./transfer-errors.js";
import {
  ensureDirectoryTreeSftp,
  deletePathSftp,
} from "./transfer-sftp-dir.js";
import { type FileWorkItem, collectFileWorkItems } from "./transfer-scan.js";
import { isRootOnlyPath, isPermissionError } from "./transfer-host-utils.js";

export async function transferSingleFile(
  deps: HostTransferDeps,
  transferId: string,
  sourceSession: SSHSessionLike,
  destSession: SSHSessionLike,
  sourcePath: string,
  destPath: string,
  move: boolean,
  reconnectMeta: TransferReconnectMeta,
  requestedParallelSegments?: number,
): Promise<TransferProgress> {
  const sourceSftp = await deps.getSessionSftp(sourceSession);
  const destSftp = await deps.getSessionSftp(destSession);
  const shouldAbort = createTransferShouldAbort(transferId);

  const reconnect = buildTransferReconnectContext(
    deps,
    transferId,
    reconnectMeta,
  );

  const stats = await promisifySftpStat(sourceSftp, sourcePath);
  if (!stats.isFile()) {
    throw new Error(`Source is not a regular file: ${sourcePath}`);
  }

  updateTransfer(transferId, {
    method: "stream",
    phase: "transferring",
    totalBytes: stats.size,
  });

  let bytesTransferred = 0;
  try {
    const destStat = await promisifySftpStat(destSftp, destPath);
    bytesTransferred = Math.min(
      safeResumeOffset(transferId, destPath, destStat.size),
      stats.size,
    );
  } catch {
    /* destination file does not exist yet */
  }

  updateTransfer(transferId, { bytesTransferred });
  const prepareStart = Date.now();
  await ensureDestParentForFile(deps, destSession, destPath);
  const prepareDestMs = elapsedMs(prepareStart);
  updateTransfer(transferId, { timings: { prepareDestMs } });

  const syncProgress = (absoluteOffset: number) => {
    bytesTransferred = absoluteOffset;
    updateTransfer(transferId, { bytesTransferred: absoluteOffset });
  };

  const tuning = selectTransferTuning(
    stats.size,
    reconnect.profileKey ? getTransferProfile(reconnect.profileKey) : undefined,
    requestedParallelSegments,
  );
  const parallelLanes = tuning.parallelSegmentCount;
  const useAbsoluteProgressOnly = parallelLanes > 1;

  throwIfCancelled(transferId);
  trackDestArtifact(transferId, destPath);
  await transferFileData(
    sourceSftp,
    destSftp,
    destSession,
    sourcePath,
    destPath,
    stats.size,
    useAbsoluteProgressOnly
      ? undefined
      : (n) => {
          bytesTransferred += n;
          updateTransfer(transferId, { bytesTransferred });
        },
    shouldAbort,
    transferId,
    reconnect,
    syncProgress,
    requestedParallelSegments,
  );

  await verifyTransferredFile(
    deps,
    transferId,
    reconnectMeta,
    sourcePath,
    destPath,
  );

  if (move) {
    await deleteSourcePathsAfterSuccess(deps, transferId, sourceSession, [
      sourcePath,
    ]);
  }

  return finalizeTransfer(transferId, {
    status: "success",
    phase: "transferring",
    method: "stream",
    bytesTransferred: stats.size,
    totalBytes: stats.size,
    sourcePaths: [sourcePath],
    destPath,
    sourceDeleted: move,
    moveRequested: move,
    timings: buildStreamTransferTimings(transferId, stats.size, prepareDestMs),
  });
}

export async function transferViaTar(
  deps: HostTransferDeps,
  transferId: string,
  sourceSession: SSHSessionLike,
  destSession: SSHSessionLike,
  sourcePaths: string[],
  destPath: string,
  move: boolean,
  reconnectMeta: TransferReconnectMeta,
): Promise<TransferProgress> {
  const sourceSftp = await deps.getSessionSftp(sourceSession);
  const destSftp = await deps.getSessionSftp(destSession);
  const reconnect = buildTransferReconnectContext(
    deps,
    transferId,
    reconnectMeta,
  );
  const archiveId = randomUUID();
  const tempArchive = `/tmp/termix-transfer-${archiveId}.tar.gz`;
  updateTransfer(transferId, { tempArchivePath: tempArchive });
  trackDestArtifact(transferId, tempArchive);
  const workingDir = getWorkingDir(sourcePaths);
  const basenames = sourcePaths.map((p) => basename(p));
  const escapedNames = basenames.map((n) => shellQuote(n)).join(" ");
  const escapedDir = escapeSingleQuoted(workingDir);
  const escapedArchive = escapeSingleQuoted(tempArchive);
  const escapedDest = escapeSingleQuoted(destPath);

  await ensureDestDirectory(deps, destSession, destPath);

  updateTransfer(transferId, {
    method: "tar",
    phase: "compressing",
  });

  throwIfCancelled(transferId);
  const compressStart = Date.now();
  const compressCmd = `cd '${escapedDir}' && tar -czf '${escapedArchive}' -- ${escapedNames}`;
  const compressResult = await execCommand(deps, sourceSession, compressCmd);
  const compressMs = elapsedMs(compressStart);
  updateTransfer(transferId, { timings: { compressMs } });
  if (compressResult.code !== 0) {
    throw new Error(
      compressResult.stderr || "Failed to compress on source host",
    );
  }

  throwIfCancelled(transferId);
  let archiveSize = 0;
  try {
    const archiveStats = await promisifySftpStat(sourceSftp, tempArchive);
    archiveSize = archiveStats.size;
  } catch {
    /* size unknown */
  }

  updateTransfer(transferId, {
    phase: "transferring",
    totalBytes: archiveSize,
    bytesTransferred: 0,
  });

  let bytesTransferred = 0;
  const transferStart = Date.now();
  const xferStats = createEmptyXferStats();
  const syncProgress = (absoluteOffset: number) => {
    bytesTransferred = absoluteOffset;
    updateTransfer(transferId, { bytesTransferred: absoluteOffset });
  };
  try {
    const fileStats = await transferFileData(
      sourceSftp,
      destSftp,
      destSession,
      tempArchive,
      tempArchive,
      archiveSize,
      (n) => {
        bytesTransferred += n;
        updateTransfer(transferId, { bytesTransferred });
      },
      () => cancelRequestedTransfers.has(transferId),
      transferId,
      reconnect,
      syncProgress,
    );
    mergeXferStats(xferStats, fileStats);
    await verifyTransferredFile(
      deps,
      transferId,
      reconnectMeta,
      tempArchive,
      tempArchive,
    );
  } catch (err) {
    if (!(err instanceof TransferCancelledError)) {
      await promisifySftpUnlink(destSftp, tempArchive).catch(() => {});
      await cleanupDestItems(deps, destSession, destPath, basenames);
    }
    throw err;
  } finally {
    await promisifySftpUnlink(sourceSftp, tempArchive);
  }
  throwIfCancelled(transferId);
  const transferMs = elapsedMs(transferStart);
  const hopTimings = buildTransferHopTimings(xferStats, transferMs);
  updateTransfer(transferId, {
    timings: {
      ...activeTransfers.get(transferId)?.timings,
      transferMs,
      ...hopTimings,
    },
  });

  updateTransfer(transferId, { phase: "extracting" });

  throwIfCancelled(transferId);
  const extractStart = Date.now();
  const extractCmd = `tar -xzf '${escapedArchive}' -C '${escapedDest}'`;
  const extractResult = await execCommand(deps, destSession, extractCmd);
  const extractMs = elapsedMs(extractStart);

  await promisifySftpUnlink(destSftp, tempArchive);

  if (extractResult.code !== 0) {
    await cleanupDestItems(deps, destSession, destPath, basenames);
    throw new Error(
      extractResult.stderr || "Failed to extract on destination host",
    );
  }

  if (move) {
    await deleteSourcePathsAfterSuccess(
      deps,
      transferId,
      sourceSession,
      sourcePaths,
    );
  }

  return finalizeTransfer(transferId, {
    status: "success",
    phase: "extracting",
    method: "tar",
    bytesTransferred,
    totalBytes: archiveSize,
    sourcePaths,
    destPath,
    sourceDeleted: move,
    moveRequested: move,
    timings: {
      ...activeTransfers.get(transferId)?.timings,
      extractMs,
      ...hopTimings,
    },
  });
}

export async function transferViaItemSftp(
  deps: HostTransferDeps,
  transferId: string,
  sourceSession: SSHSessionLike,
  destSession: SSHSessionLike,
  sourcePaths: string[],
  destPath: string,
  move: boolean,
  destPlatform: TransferPlatform,
  reconnectMeta: TransferReconnectMeta,
): Promise<TransferProgress> {
  const sourceSftp = await deps.getSessionSftp(sourceSession);
  const destSftp = await deps.getSessionSftp(destSession);
  const reconnect = buildTransferReconnectContext(
    deps,
    transferId,
    reconnectMeta,
  );

  const createdDirs = new Set<string>();
  await ensureDirectoryTreeSftp(destSftp, destPath, createdDirs);

  const allWork: FileWorkItem[] = [];
  for (const sourcePath of sourcePaths) {
    const items = await collectFileWorkItems(sourceSftp, sourcePath, destPath);
    allWork.push(...items);
  }

  allWork.sort((a, b) => b.size - a.size);

  const totalBytes = allWork.reduce((sum, item) => sum + item.size, 0);

  updateTransfer(transferId, {
    method: "item_sftp",
    phase: "transferring",
    totalItems: allWork.length,
    itemsCompleted: 0,
    totalBytes,
    bytesTransferred: 0,
  });

  const failedPaths: string[] = [];
  const createdFiles: string[] = [];
  let itemsCompleted = 0;
  let bytesTransferred = 0;
  const transferStart = Date.now();
  const xferStats = createEmptyXferStats();

  const letGo = holdPauseGate(transferId);
  try {
    for (const item of allWork) {
      throwIfCancelled(transferId);
      trackDestArtifact(transferId, item.destPath);
      const bytesBeforeItem = bytesTransferred;
      try {
        const parentDir = dirname(item.destPath);
        if (parentDir && !isRootOnlyPath(parentDir)) {
          await ensureDirectoryTreeSftp(destSftp, parentDir, createdDirs);
        }
        const itemStats = await promisifySftpStat(sourceSftp, item.sourcePath);
        const itemXferStats = await transferFileData(
          sourceSftp,
          destSftp,
          destSession,
          item.sourcePath,
          item.destPath,
          itemStats.size,
          (n) => {
            bytesTransferred += n;
            updateTransfer(transferId, { bytesTransferred });
          },
          () => cancelRequestedTransfers.has(transferId),
          transferId,
          reconnect,
          (absoluteOffset) => {
            bytesTransferred = bytesBeforeItem + absoluteOffset;
            updateTransfer(transferId, { bytesTransferred });
          },
        );
        mergeXferStats(xferStats, itemXferStats);
        await verifyTransferredFile(
          deps,
          transferId,
          reconnectMeta,
          item.sourcePath,
          item.destPath,
        );
        updateTransfer(transferId, { phase: "transferring" });
        if (destPlatform !== "windows") {
          await promisifySftpChmod(destSftp, item.destPath, item.mode);
        }
        createdFiles.push(item.destPath);
        itemsCompleted++;
        updateTransfer(transferId, { itemsCompleted, bytesTransferred });
      } catch (err) {
        if (isPermissionError(err as Error)) {
          failedPaths.push(item.sourcePath);
          itemsCompleted++;
          updateTransfer(transferId, { itemsCompleted, bytesTransferred });
          continue;
        }
        if (!(err instanceof TransferCancelledError)) {
          await deletePathSftp(destSftp, item.destPath).catch(() => {});
          for (const created of [...createdFiles].reverse()) {
            await deletePathSftp(destSftp, created).catch(() => {});
          }
        }
        throw err;
      }
    }
  } finally {
    letGo();
  }

  const transferMs = elapsedMs(transferStart);
  const hopTimings = buildTransferHopTimings(xferStats, transferMs);

  const status: TransferStatus = failedPaths.length > 0 ? "partial" : "success";

  // Move only after every file succeeded, never delete source on partial transfer
  if (status === "success" && move) {
    await deleteSourcePathsAfterSuccess(
      deps,
      transferId,
      sourceSession,
      sourcePaths,
    );
  }

  return finalizeTransfer(transferId, {
    status,
    phase: "transferring",
    method: "item_sftp",
    itemsCompleted,
    totalItems: allWork.length,
    failedPaths: failedPaths.length > 0 ? failedPaths : undefined,
    sourcePaths,
    destPath,
    sourceDeleted: status === "success" && move,
    moveRequested: move,
    integrityVerified: status === "success",
    timings: {
      ...activeTransfers.get(transferId)?.timings,
      transferMs,
      ...hopTimings,
    },
  });
}
