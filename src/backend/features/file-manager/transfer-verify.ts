import { getErrorMessage } from "../../utils/error-message.js";
import {
  type SFTPWrapper,
  updateTransfer,
  createTransferShouldAbort,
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
import { deletePathSftp } from "./transfer-sftp-dir.js";
import { joinPath } from "./transfer-paths.js";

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

export class SourceCleanupError extends Error {}

export async function deleteSourcePathsAfterSuccess(
  reconnect: TransferReconnectContext,
  sourcePaths: string[],
): Promise<void> {
  const { transferId } = reconnect;
  const deleteStart = Date.now();
  try {
    const { sourceSftp } = await openTransferSides(reconnect);
    for (const path of sourcePaths) await deletePathSftp(sourceSftp, path);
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

export async function cleanupDestItems(
  destSftp: SFTPWrapper,
  destDir: string,
  basenames: string[],
): Promise<void> {
  for (const name of basenames) {
    const target = joinPath(destDir, name);
    try {
      await deletePathSftp(destSftp, target);
    } catch {
      /* best effort */
    }
  }
}
