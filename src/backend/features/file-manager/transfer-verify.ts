import {
  type HostTransferDeps,
  updateTransfer,
  createTransferShouldAbort,
  activeTransfers,
  type SSHSessionLike,
} from "./transfer-state.js";
import type { TransferReconnectMeta } from "./transfer-sessions.js";
import { verifySftpFileIntegrity } from "./transfer-integrity.js";
import { TransferCancelledError } from "./transfer-errors.js";
import { elapsedMs } from "./transfer-stats.js";
import { deletePathSftp } from "./transfer-sftp-dir.js";
import { joinPath } from "./transfer-paths.js";

export async function verifyTransferredFile(
  deps: HostTransferDeps,
  transferId: string,
  reconnectMeta: TransferReconnectMeta,
  sourcePath: string,
  destPath: string,
): Promise<void> {
  const verifyStart = Date.now();
  updateTransfer(transferId, {
    phase: "verifying",
    lastActivityAt: verifyStart,
  });
  // No bytes are copied here, so reading has to count as activity or a large
  // file is taken for a hung transfer.
  let lastReport = verifyStart;
  const reportActivity = () => {
    const now = Date.now();
    if (now - lastReport < 1000) return;
    lastReport = now;
    updateTransfer(transferId, { lastActivityAt: now });
  };
  const [sourceSession, destSession] = await Promise.all([
    deps.openDedicatedTransferSession(
      reconnectMeta.browseSourceSessionId,
      reconnectMeta.dedicatedSourceSessionId,
      reconnectMeta.userId,
      transferId,
      { allowBrowseDisconnected: true },
    ),
    deps.openDedicatedTransferSession(
      reconnectMeta.browseDestSessionId,
      reconnectMeta.dedicatedDestSessionId,
      reconnectMeta.userId,
      transferId,
      { allowBrowseDisconnected: true },
    ),
  ]);
  const [sourceSftp, destSftp] = await Promise.all([
    deps.getSessionSftp(sourceSession),
    deps.getSessionSftp(destSession),
  ]);
  await verifySftpFileIntegrity(
    sourceSftp,
    destSftp,
    sourcePath,
    destPath,
    createTransferShouldAbort(transferId),
    () => new TransferCancelledError(),
    reportActivity,
  );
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
  deps: HostTransferDeps,
  transferId: string,
  sourceSession: SSHSessionLike,
  sourcePaths: string[],
): Promise<number> {
  const deleteStart = Date.now();
  try {
    const sourceSftp = await deps.getSessionSftp(sourceSession);
    for (const path of sourcePaths) await deletePathSftp(sourceSftp, path);
  } catch (cause) {
    throw new SourceCleanupError("Could not finish removing the source", {
      cause,
    });
  }
  const sourceDeleteMs = elapsedMs(deleteStart);
  updateTransfer(transferId, {
    sourceDeleted: true,
    timings: {
      ...activeTransfers.get(transferId)?.timings,
      sourceDeleteMs,
    },
  });
  return sourceDeleteMs;
}

export async function cleanupDestItems(
  deps: HostTransferDeps,
  destSession: SSHSessionLike,
  destDir: string,
  basenames: string[],
): Promise<void> {
  const destSftp = await deps.getSessionSftp(destSession);
  for (const name of basenames) {
    const target = joinPath(destDir, name);
    try {
      await deletePathSftp(destSftp, target);
    } catch {
      /* best effort */
    }
  }
}
