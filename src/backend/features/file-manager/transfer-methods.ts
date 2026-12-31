import { randomUUID } from "node:crypto";
import { shellQuote } from "../../../types/shell-quote.js";
import { trimEnd } from "./trim.js";
import {
  promisifySftpMkdir,
  promisifySftpRmdir,
  promisifySftpStat,
  promisifySftpUnlink,
} from "./sftp-promisify.js";
import { holdPauseGate, transferFileData } from "./transfer-copy-segments.js";
import { isRecoverableTransferError } from "./transfer-errors.js";
import { isPermissionError } from "./transfer-host-utils.js";
import { IntegrityError } from "./transfer-integrity.js";
import { basename, dirname, isAtOrBelow } from "./transfer-paths.js";
import {
  copyFile,
  copyFolder,
  copyLink,
  finishFolders,
  ItemError,
} from "./transfer-place.js";
import type { TransferEntry } from "./transfer-scan.js";
import {
  execCommand,
  liveSides,
  openTransferSides,
  type TransferSides,
} from "./transfer-sessions.js";
import { throughStage, type TransferPlan } from "./transfer-stage.js";
import {
  activeTransfers,
  buildStreamTransferTimings,
  createTransferShouldAbort,
  throwIfCancelled,
  updateTransfer,
  type TransferProgress,
} from "./transfer-state.js";
import {
  buildTransferHopTimings,
  createEmptyXferStats,
  elapsedMs,
  mergeXferStats,
} from "./transfer-stats.js";
import { verifyTransferredFile } from "./transfer-verify.js";
import { UploadGuardError } from "./upload-guard.js";
import { lstatOrNull } from "./upload-parts.js";

/** How a copy ended. The engine reports it. */
export type TransferResult = Partial<TransferProgress> & {
  status: "success" | "partial";
};

/** The bytes this transfer has moved, on top of the files before this one. */
const reportBytes =
  (transferId: string, before = 0) =>
  (bytes: number) =>
    updateTransfer(transferId, { bytesTransferred: before + bytes });

export async function transferSingleFile(
  { reconnect, scan }: TransferPlan,
  sides: TransferSides,
  prepareDestMs: number,
  parallelSegmentCount?: number,
): Promise<TransferResult> {
  const { transferId } = reconnect;
  const [file] = scan.entries;
  updateTransfer(transferId, {
    method: "stream",
    phase: "transferring",
    totalBytes: file.size,
  });
  throwIfCancelled(transferId);
  const { size } = await copyFile(reconnect, sides, file, {
    onBytes: reportBytes(transferId),
    parallelSegmentCount,
  });
  return {
    status: "success",
    phase: "transferring",
    bytesTransferred: size,
    timings: buildStreamTransferTimings(transferId, size, prepareDestMs),
  };
}

export async function transferViaTar(
  plan: TransferPlan,
  sides: TransferSides,
): Promise<TransferResult> {
  const { reconnect, roots } = plan;
  const { deps, transferId } = reconnect;
  const shouldAbort = createTransferShouldAbort(transferId);
  const packed = `/tmp/termix-transfer-${randomUUID()}.tar.gz`;
  const run = async (
    side: "sourceSession" | "destSession",
    command: string,
    failure: string,
  ) => {
    const { [side]: session } = await openTransferSides(reconnect);
    const result = await execCommand(deps, session, command, { shouldAbort });
    if (result.code !== 0) throw new Error(result.stderr || failure);
  };
  const addTimings = (timings: TransferProgress["timings"]) =>
    updateTransfer(transferId, {
      timings: { ...activeTransfers.get(transferId)?.timings, ...timings },
    });

  updateTransfer(transferId, { method: "tar", phase: "compressing" });
  throwIfCancelled(transferId);
  let archiveSize = 0;
  try {
    const compressStart = Date.now();
    const names = roots.map(({ sourcePath }) =>
      shellQuote(basename(sourcePath)),
    );
    await run(
      "sourceSession",
      `umask 077 && cd ${shellQuote(dirname(roots[0].sourcePath))} && tar -czf ${shellQuote(packed)} -- ${names.join(" ")}`,
      "Failed to compress on source host",
    );
    addTimings({ compressMs: elapsedMs(compressStart) });
    throwIfCancelled(transferId);
    ({ size: archiveSize } = await promisifySftpStat(sides.sourceSftp, packed));

    await throughStage(plan, async ({ files, archive }) => {
      updateTransfer(transferId, {
        phase: "transferring",
        totalBytes: archiveSize,
        bytesTransferred: 0,
      });
      const transferStart = Date.now();
      const stats = await transferFileData({
        sides: await liveSides(reconnect, sides),
        sourcePath: packed,
        destPath: archive,
        fileSize: archiveSize,
        onBytes: reportBytes(transferId),
        reconnect,
      });
      await verifyTransferredFile(reconnect, packed, archive);
      const transferMs = elapsedMs(transferStart);
      addTimings({ transferMs, ...buildTransferHopTimings(stats, transferMs) });

      updateTransfer(transferId, { phase: "extracting" });
      throwIfCancelled(transferId);
      const extractStart = Date.now();
      await run(
        "destSession",
        `tar -xpzf ${shellQuote(archive)} -C ${shellQuote(files)}`,
        "Failed to extract on destination host",
      );
      addTimings({ extractMs: elapsedMs(extractStart) });
    });
  } finally {
    // Nobody misses a leftover archive in /tmp enough to fail the copy.
    await openTransferSides(reconnect)
      .then(({ sourceSftp }) => promisifySftpUnlink(sourceSftp, packed))
      .catch(() => {});
  }
  return {
    status: "success",
    bytesTransferred: archiveSize,
    timings: activeTransfers.get(transferId)?.timings,
  };
}

/** True for a problem with one item. Anything else ends the whole copy. */
function onlyThisItem(error: unknown): error is Error {
  if (!(error instanceof Error) || isRecoverableTransferError(error))
    return false;
  return (
    error instanceof ItemError ||
    error instanceof IntegrityError ||
    error instanceof UploadGuardError ||
    isPermissionError(error) ||
    (error as { code?: unknown }).code === 2
  );
}

/**
 * Names that differ only in case are one file on some disks, where the second
 * would replace the first. Those are left out there.
 */
async function caseClashes(
  { folder, reconnect, scan }: TransferPlan,
  destSftp: TransferSides["destSftp"],
): Promise<Set<TransferEntry>> {
  const seen = new Set<string>();
  const clashes: TransferEntry[] = [];
  for (const entry of scan.entries) {
    const name = entry.destPath.toLowerCase();
    if (seen.has(name)) clashes.push(entry);
    seen.add(name);
  }
  if (clashes.length === 0) return new Set();
  const probe = `${trimEnd(folder)}/.case-${reconnect.transferId}`;
  await promisifySftpMkdir(destSftp, probe, 0o700);
  try {
    const other = await lstatOrNull(
      destSftp,
      `${trimEnd(folder)}/.CASE-${reconnect.transferId}`,
    );
    return new Set(other ? clashes : []);
  } finally {
    await promisifySftpRmdir(destSftp, probe).catch(() => {});
  }
}

/** Copies one item after another. One that can't be copied is named at the end. */
export async function transferViaItemSftp(
  plan: TransferPlan,
  sides: TransferSides,
): Promise<TransferResult> {
  const { reconnect, scan } = plan;
  const { transferId } = reconnect;
  const { entries } = scan;
  const ofKind = (kind: TransferEntry["kind"]) =>
    entries.filter((entry) => entry.kind === kind);
  const files = ofKind("file").sort((a, b) => b.size - a.size);

  updateTransfer(transferId, {
    method: "item_sftp",
    phase: "transferring",
    totalItems: entries.length,
    itemsCompleted: 0,
    totalBytes: files.reduce((sum, { size }) => sum + size, 0),
    bytesTransferred: 0,
  });

  const clashes = await caseClashes(plan, sides.destSftp);
  const failedPaths: string[] = [];
  const closed: string[] = [];
  let itemsCompleted = 0;
  let bytesTransferred = 0;
  const xferStats = createEmptyXferStats();
  const transferStart = Date.now();

  const copyOne = async (entry: TransferEntry) => {
    if (
      entry.kind === "other" ||
      clashes.has(entry) ||
      closed.some((folder) => isAtOrBelow(entry.destPath, folder))
    )
      throw new ItemError(`Can't copy ${entry.sourcePath}`);
    if (entry.kind === "folder") return copyFolder(transferId, sides, entry);
    if (entry.kind === "link") return copyLink(transferId, sides, entry);
    const stats = await copyFile(reconnect, sides, entry, {
      onBytes: reportBytes(transferId, bytesTransferred),
    });
    mergeXferStats(xferStats, stats);
    bytesTransferred += stats.size;
  };

  const letGo = holdPauseGate(transferId);
  try {
    // Folders come before what is in them. Links go last, so nothing is ever
    // written through one.
    for (const entry of [
      ...ofKind("folder"),
      ...ofKind("other"),
      ...files,
      ...ofKind("link"),
    ]) {
      throwIfCancelled(transferId);
      sides = await liveSides(reconnect, sides);
      try {
        await copyOne(entry);
      } catch (error) {
        if (!onlyThisItem(error)) throw error;
        failedPaths.push(entry.sourcePath);
        if (entry.kind === "folder") closed.push(entry.destPath);
      }
      itemsCompleted++;
      updateTransfer(transferId, {
        phase: "transferring",
        itemsCompleted,
        bytesTransferred,
      });
    }
    sides = await liveSides(reconnect, sides);
    await finishFolders(transferId, sides, entries);
  } finally {
    letGo();
  }

  const transferMs = elapsedMs(transferStart);
  const allCopied = failedPaths.length === 0;
  return {
    status: allCopied ? "success" : "partial",
    phase: "transferring",
    itemsCompleted,
    failedPaths: allCopied ? undefined : failedPaths,
    integrityVerified: allCopied,
    timings: {
      ...activeTransfers.get(transferId)?.timings,
      transferMs,
      ...buildTransferHopTimings(xferStats, transferMs),
    },
  };
}
