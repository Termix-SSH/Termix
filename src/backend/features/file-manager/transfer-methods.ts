import { randomUUID } from "crypto";
import {
  type TransferProgress,
  updateTransfer,
  throwIfCancelled,
  trackDestArtifact,
  finalizeTransfer,
  buildStreamTransferTimings,
  activeTransfers,
  createTransferShouldAbort,
} from "./transfer-state.js";
import {
  ensureDestParentForFile,
  ensureDestDirectory,
  execCommand,
  liveSides,
  openTransferSides,
  type TransferReconnectContext,
  type TransferSides,
} from "./transfer-sessions.js";
import {
  promisifySftpStat,
  promisifySftpUnlink,
  promisifySftpChmod,
} from "./sftp-promisify.js";
import { forgetConfirmed } from "./transfer-confirmed.js";
import {
  elapsedMs,
  createEmptyXferStats,
  mergeXferStats,
  buildTransferHopTimings,
} from "./transfer-stats.js";
import { holdPauseGate, transferFileData } from "./transfer-copy-segments.js";
import {
  verifyTransferredFile,
  deleteSourcePathsAfterSuccess,
  cleanupDestItems,
} from "./transfer-verify.js";
import {
  getWorkingDir,
  basename,
  type TransferPlatform,
  dirname,
} from "./transfer-paths.js";
import { shellQuote } from "../../../types/shell-quote.js";
import { TransferCancelledError } from "./transfer-errors.js";
import {
  ensureDirectoryTreeSftp,
  deletePathSftp,
} from "./transfer-sftp-dir.js";
import { type FileWorkItem, collectFileWorkItems } from "./transfer-scan.js";
import { isRootOnlyPath, isPermissionError } from "./transfer-host-utils.js";

/** The bytes this transfer has moved, on top of the files before this one. */
const reportBytes =
  (transferId: string, before = 0) =>
  (bytes: number) =>
    updateTransfer(transferId, { bytesTransferred: before + bytes });

export async function transferSingleFile(
  reconnect: TransferReconnectContext,
  sides: TransferSides,
  sourcePath: string,
  destPath: string,
  move: boolean,
  parallelSegmentCount?: number,
): Promise<TransferProgress> {
  const { deps, transferId } = reconnect;
  const { size } = await promisifySftpStat(sides.sourceSftp, sourcePath);
  updateTransfer(transferId, {
    method: "stream",
    phase: "transferring",
    totalBytes: size,
  });

  const prepareStart = Date.now();
  await ensureDestParentForFile(deps, sides.destSession, destPath);
  const prepareDestMs = elapsedMs(prepareStart);
  updateTransfer(transferId, { timings: { prepareDestMs } });

  throwIfCancelled(transferId);
  trackDestArtifact(transferId, destPath);
  await transferFileData({
    sides,
    sourcePath,
    destPath,
    fileSize: size,
    onBytes: reportBytes(transferId),
    reconnect,
    parallelSegmentCount,
  });
  await verifyTransferredFile(reconnect, sourcePath, destPath);
  if (move) await deleteSourcePathsAfterSuccess(reconnect, [sourcePath]);

  return finalizeTransfer(transferId, {
    status: "success",
    phase: "transferring",
    bytesTransferred: size,
    sourceDeleted: move,
    timings: buildStreamTransferTimings(transferId, size, prepareDestMs),
  });
}

export async function transferViaTar(
  reconnect: TransferReconnectContext,
  sides: TransferSides,
  sourcePaths: string[],
  destPath: string,
  move: boolean,
): Promise<TransferProgress> {
  const { deps, transferId } = reconnect;
  const tempArchive = `/tmp/termix-transfer-${randomUUID()}.tar.gz`;
  updateTransfer(transferId, { tempArchivePath: tempArchive });
  trackDestArtifact(transferId, tempArchive);
  const basenames = sourcePaths.map((p) => basename(p));
  // Nobody misses a leftover archive in /tmp enough to fail the copy.
  const removeArchive = (side: "sourceSftp" | "destSftp") =>
    openTransferSides(reconnect)
      .then((now) => promisifySftpUnlink(now[side], tempArchive))
      .catch(() => {});

  await ensureDestDirectory(deps, sides.destSession, destPath);
  updateTransfer(transferId, { method: "tar", phase: "compressing" });

  throwIfCancelled(transferId);
  let transferMs: number;
  let archiveSize: number;
  const xferStats = createEmptyXferStats();
  try {
    const compressStart = Date.now();
    const packed = await execCommand(
      deps,
      sides.sourceSession,
      `cd ${shellQuote(getWorkingDir(sourcePaths))} && tar -czf ${shellQuote(tempArchive)} -- ${basenames.map(shellQuote).join(" ")}`,
      { shouldAbort: createTransferShouldAbort(transferId) },
    );
    updateTransfer(transferId, {
      timings: { compressMs: elapsedMs(compressStart) },
    });
    if (packed.code !== 0) {
      throw new Error(packed.stderr || "Failed to compress on source host");
    }
    throwIfCancelled(transferId);

    ({ size: archiveSize } = await promisifySftpStat(
      sides.sourceSftp,
      tempArchive,
    ));
    updateTransfer(transferId, {
      phase: "transferring",
      totalBytes: archiveSize,
      bytesTransferred: 0,
    });

    const transferStart = Date.now();
    mergeXferStats(
      xferStats,
      await transferFileData({
        sides,
        sourcePath: tempArchive,
        destPath: tempArchive,
        fileSize: archiveSize,
        onBytes: reportBytes(transferId),
        reconnect,
      }),
    );
    await verifyTransferredFile(reconnect, tempArchive, tempArchive);
    transferMs = elapsedMs(transferStart);
  } catch (err) {
    await removeArchive("sourceSftp");
    if (!(err instanceof TransferCancelledError)) {
      await removeArchive("destSftp");
    }
    throw err;
  }
  await removeArchive("sourceSftp");

  updateTransfer(transferId, {
    phase: "extracting",
    timings: {
      ...activeTransfers.get(transferId)?.timings,
      transferMs,
      ...buildTransferHopTimings(xferStats, transferMs),
    },
  });

  throwIfCancelled(transferId);
  const extractStart = Date.now();
  const { destSession, destSftp } = await openTransferSides(reconnect);
  const unpacked = await execCommand(
    deps,
    destSession,
    `tar -xzf ${shellQuote(tempArchive)} -C ${shellQuote(destPath)}`,
  );
  const extractMs = elapsedMs(extractStart);
  await removeArchive("destSftp");

  if (unpacked.code !== 0) {
    await cleanupDestItems(destSftp, destPath, basenames);
    throw new Error(unpacked.stderr || "Failed to extract on destination host");
  }

  if (move) await deleteSourcePathsAfterSuccess(reconnect, sourcePaths);

  return finalizeTransfer(transferId, {
    status: "success",
    bytesTransferred: archiveSize,
    sourceDeleted: move,
    timings: { ...activeTransfers.get(transferId)?.timings, extractMs },
  });
}

export async function transferViaItemSftp(
  reconnect: TransferReconnectContext,
  sides: TransferSides,
  sourcePaths: string[],
  destPath: string,
  move: boolean,
  destPlatform: TransferPlatform,
): Promise<TransferProgress> {
  const { transferId } = reconnect;
  const createdDirs = new Set<string>();
  await ensureDirectoryTreeSftp(sides.destSftp, destPath, createdDirs);

  const allWork: FileWorkItem[] = [];
  for (const sourcePath of sourcePaths) {
    const items = await collectFileWorkItems(
      sides.sourceSftp,
      sourcePath,
      destPath,
    );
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
  const written = new Set<string>();
  let itemsCompleted = 0;
  let bytesTransferred = 0;
  const transferStart = Date.now();
  const xferStats = createEmptyXferStats();

  const letGo = holdPauseGate(transferId);
  try {
    for (const item of allWork) {
      throwIfCancelled(transferId);
      try {
        sides = await liveSides(reconnect, sides);
        const parentDir = dirname(item.destPath);
        if (parentDir && !isRootOnlyPath(parentDir)) {
          await ensureDirectoryTreeSftp(sides.destSftp, parentDir, createdDirs);
        }
        const { size } = await promisifySftpStat(
          sides.sourceSftp,
          item.sourcePath,
        );
        trackDestArtifact(transferId, item.destPath);
        written.add(item.destPath);
        mergeXferStats(
          xferStats,
          await transferFileData({
            sides,
            sourcePath: item.sourcePath,
            destPath: item.destPath,
            fileSize: size,
            onBytes: reportBytes(transferId, bytesTransferred),
            reconnect,
          }),
        );
        bytesTransferred += size;
        await verifyTransferredFile(reconnect, item.sourcePath, item.destPath);
        updateTransfer(transferId, { phase: "transferring" });
        if (destPlatform !== "windows") {
          sides = await liveSides(reconnect, sides);
          await promisifySftpChmod(sides.destSftp, item.destPath, item.mode);
        }
        itemsCompleted++;
        updateTransfer(transferId, { itemsCompleted, bytesTransferred });
      } catch (err) {
        if (isPermissionError(err as Error)) {
          failedPaths.push(item.sourcePath);
          written.delete(item.destPath);
          itemsCompleted++;
          updateTransfer(transferId, { itemsCompleted, bytesTransferred });
          continue;
        }
        if (!(err instanceof TransferCancelledError)) {
          await openTransferSides(reconnect)
            .then(async ({ destSftp }) => {
              for (const path of written)
                await deletePathSftp(destSftp, path).catch(() => {});
            })
            .catch(() => {});
          forgetConfirmed(transferId);
        }
        throw err;
      }
    }
  } finally {
    letGo();
  }

  const transferMs = elapsedMs(transferStart);
  const hopTimings = buildTransferHopTimings(xferStats, transferMs);

  // The source goes only when every file made it.
  const allCopied = failedPaths.length === 0;
  if (allCopied && move) {
    await deleteSourcePathsAfterSuccess(reconnect, sourcePaths);
  }

  return finalizeTransfer(transferId, {
    status: allCopied ? "success" : "partial",
    phase: "transferring",
    itemsCompleted,
    failedPaths: allCopied ? undefined : failedPaths,
    sourceDeleted: allCopied && move,
    integrityVerified: allCopied,
    timings: {
      ...activeTransfers.get(transferId)?.timings,
      transferMs,
      ...hopTimings,
    },
  });
}
