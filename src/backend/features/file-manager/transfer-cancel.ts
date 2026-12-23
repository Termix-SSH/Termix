import {
  activeTransfers,
  cancelRequestedTransfers,
  pauseGates,
  updateTransfer,
  cancelWatchdogs,
  finalizeTransfer,
  cancelledProgressPatch,
  activeXferControls,
} from "./transfer-state.js";
import { pluginCtx } from "./plugin-ctx.js";
import { TransferCancelledError } from "./transfer-errors.js";

export function requestTransferCancel(
  transferId: string,
  userId: string,
): boolean {
  const progress = activeTransfers.get(transferId);
  if (
    !progress ||
    progress.userId !== userId ||
    progress.status !== "running"
  ) {
    return false;
  }
  cancelRequestedTransfers.add(transferId);
  pauseGates.get(transferId)?.set(false);
  updateTransfer(transferId, { message: "Cancellation requested" });
  void forceAbortActiveXfer(transferId);

  if (!cancelWatchdogs.has(transferId)) {
    cancelWatchdogs.set(
      transferId,
      setTimeout(() => {
        cancelWatchdogs.delete(transferId);
        const current = activeTransfers.get(transferId);
        if (
          current?.status === "running" &&
          cancelRequestedTransfers.has(transferId)
        ) {
          void forceAbortActiveXfer(transferId);
          finalizeTransfer(
            transferId,
            cancelledProgressPatch(current, {
              status: "cancelled",
              phase: current.phase ?? "transferring",
              message: "Transfer cancelled by user",
              method: current.method,
              sourcePaths: current.sourcePaths,
              destPath: current.destPath,
              bytesTransferred: current.bytesTransferred,
              totalBytes: current.totalBytes,
              itemsCompleted: current.itemsCompleted,
              totalItems: current.totalItems,
              moveRequested: current.moveRequested,
              sourceDeleted: false,
            }),
          );
          pluginCtx().log.warn(
            `Force-finalized stuck transfer after cancel: ${transferId}`,
          );
        }
      }, 8000),
    );
  }

  return true;
}

async function forceAbortActiveXfer(transferId: string): Promise<void> {
  const control = activeXferControls.get(transferId);
  if (!control) return;
  control.abort(new TransferCancelledError());
  await control.closeResources().catch(() => {});
}
