import { getErrorMessage } from "../../utils/error-message.js";
import {
  updateTransfer,
  createTransferShouldAbort,
  throwIfCancelled,
  activeTransfers,
} from "./transfer-state.js";
import {
  dropTransferSides,
  openTransferSides,
  type TransferReconnectContext,
} from "./transfer-sessions.js";
import { forgetConfirmed } from "./transfer-confirmed.js";
import {
  IntegrityError,
  verifySftpFileIntegrity,
} from "./transfer-integrity.js";
import {
  isRecoverableTransferError,
  TransferCancelledError,
} from "./transfer-errors.js";
import { elapsedMs } from "./transfer-stats.js";
import { promisifySftpRmdir, promisifySftpUnlink } from "./sftp-promisify.js";
import { keepMade } from "./transfer-made.js";
import { isAtOrBelow } from "./transfer-paths.js";
import {
  sameTree,
  scanSource,
  type TransferRoot,
  type TransferScan,
} from "./transfer-scan.js";

/** Compares both files. A link that drops meanwhile is opened once more. */
export async function verifyTransferredFile(
  reconnect: TransferReconnectContext,
  sourcePath: string,
  destPath: string,
): Promise<void> {
  const { transferId } = reconnect;
  updateTransfer(transferId, { phase: "verifying" });
  const verifyStart = Date.now();
  const verify = async () => {
    const { sourceSftp, destSftp } = await openTransferSides(reconnect);
    await verifySftpFileIntegrity(
      sourceSftp,
      destSftp,
      sourcePath,
      destPath,
      createTransferShouldAbort(transferId),
      () => new TransferCancelledError(),
    );
  };
  try {
    await verify().catch(async (error) => {
      if (!isRecoverableTransferError(error)) throw error;
      await dropTransferSides(reconnect, 1, getErrorMessage(error));
      await verify();
    });
  } catch (error) {
    // Retry has to copy a file again that arrived wrong.
    if (error instanceof IntegrityError) forgetConfirmed(transferId, destPath);
    throw error;
  }
  const current = activeTransfers.get(transferId);
  updateTransfer(transferId, {
    integrityVerified: true,
    timings: {
      ...current?.timings,
      verifyMs: (current?.timings?.verifyMs ?? 0) + elapsedMs(verifyStart),
    },
  });
}

/** The copy is complete, but the source is still there, or part of it. */
export class SourceCleanupError extends Error {}

/**
 * Removes what was copied and nothing else. A source that changed since the
 * scan stays, so nothing new in it is lost.
 */
export async function removeSource(
  reconnect: TransferReconnectContext,
  roots: TransferRoot[],
  scan: TransferScan,
): Promise<void> {
  const { transferId } = reconnect;
  const checkpoint = () => throwIfCancelled(transferId);
  checkpoint();
  const deleteStart = Date.now();
  let { sourceSftp } = await openTransferSides(reconnect);
  if (!sameTree(scan, await scanSource(sourceSftp, roots, checkpoint)))
    throw new SourceCleanupError(
      "The source changed while it was copied, so it was not removed",
    );
  checkpoint();
  keepMade(transferId);
  try {
    ({ sourceSftp } = await openTransferSides(reconnect));
    // Picking a folder and something in it names that item twice.
    const remove = async (run: typeof promisifySftpRmdir, path: string) => {
      try {
        await run(sourceSftp, path);
      } catch (error) {
        if ((error as { code?: unknown }).code !== 2) throw error;
      }
    };
    for (const path of scan.linkedRoots)
      await remove(promisifySftpUnlink, path);
    const linked = [...scan.linkedRoots];
    for (const { sourcePath, kind } of [...scan.entries].reverse()) {
      if (linked.some((root) => isAtOrBelow(sourcePath, root))) continue;
      await remove(
        kind === "folder" ? promisifySftpRmdir : promisifySftpUnlink,
        sourcePath,
      );
    }
  } catch (cause) {
    throw new SourceCleanupError("Could not finish removing the source", {
      cause,
    });
  }
  updateTransfer(transferId, {
    sourceDeleted: true,
    timings: {
      ...activeTransfers.get(transferId)?.timings,
      sourceDeleteMs: elapsedMs(deleteStart),
    },
  });
}
