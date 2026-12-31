import {
  type TransferFileHandles,
  type PipelinedXferOptions,
  runFastSftpCopy,
  closeTransferHandlesSafe,
  openTransferFileHandles,
} from "./transfer-copy.js";
import {
  createHopWallClock,
  type PipelinedXferStats,
  hopSpanMs,
} from "./transfer-stats.js";
import {
  clampParallelSegmentCount,
  SFTP_XFER_SEGMENT_SIZE,
  buildSegmentCopyJobs,
  type SegmentCopyJob,
} from "./transfer-segment-copy.js";
import {
  TransferCancelledError,
  isRecoverableTransferError,
} from "./transfer-errors.js";
import { pluginCtx } from "./plugin-ctx.js";
import {
  confirmBytes,
  finishedSegments,
  forgetConfirmed,
  confirmSegment,
  safeResumeOffset,
} from "./transfer-confirmed.js";
import { getErrorMessage } from "../../utils/error-message.js";
import {
  closeTransferSides,
  dropTransferSides,
  openTransferSides,
  type TransferReconnectContext,
  type TransferSides,
} from "./transfer-sessions.js";
import {
  updateTransfer,
  activeTransfers,
  activeXferControls,
  createTransferShouldAbort,
  pauseGates,
} from "./transfer-state.js";
import { promisifySftpStat } from "./sftp-promisify.js";
import {
  selectTransferTuning,
  getTransferProfile,
  recordTransferProfile,
} from "./transfer-tuning.js";
import { TransferPause } from "./transfer-pause.js";
import { setTransferPausable } from "./transfer-jobs.js";
import { speedLimits } from "./speed-limit.js";

/** Files above this size use segmented copy; smaller files use a single scheduler run. */
const SFTP_XFER_SEGMENT_THRESHOLD = 32 * 1024 * 1024;
/** Tries of one segment, each on fresh connections, before the copy fails. */
const SEGMENT_MAX_ATTEMPTS = 4;
/** Restarts of a whole file after that. */
const COPY_MAX_ATTEMPTS = 2;

async function runFastSftpCopySegmentedSequential(
  handles: TransferFileHandles,
  fileSize: number,
  options: PipelinedXferOptions,
  sourceReadClock: ReturnType<typeof createHopWallClock>,
  destWriteClock: ReturnType<typeof createHopWallClock>,
  sourcePath: string,
  destPath: string,
): Promise<TransferFileHandles> {
  const transferId = options.transferId;
  const segmentCount = Math.ceil(fileSize / SFTP_XFER_SEGMENT_SIZE);
  let offset = options.initialOffset ?? 0;
  let currentHandles = handles;

  while (offset < fileSize) {
    if (options.shouldAbort?.()) {
      throw new TransferCancelledError();
    }

    let segLen = Math.min(SFTP_XFER_SEGMENT_SIZE, fileSize - offset);
    const segmentIndex = Math.floor(offset / SFTP_XFER_SEGMENT_SIZE);
    let attempts = 0;

    while (true) {
      pluginCtx().log.info(
        `Transfer segment started: ${transferId} segment ${segmentIndex}/${segmentCount} (offset=${offset}, len=${segLen}, attempt=${attempts + 1})`,
      );

      try {
        await runFastSftpCopy(
          currentHandles.sourceSftp,
          currentHandles.srcHandle,
          currentHandles.destSftp,
          currentHandles.dstHandle,
          segLen,
          offset,
          { ...options, segmentIndex },
          sourceReadClock,
          destWriteClock,
        );

        pluginCtx().log.info(
          `Transfer segment completed: ${transferId} segment ${segmentIndex}/${segmentCount} (offset=${offset}, len=${segLen})`,
        );

        offset += segLen;
        confirmBytes(transferId, destPath, offset);
        break;
      } catch (err) {
        if (err instanceof TransferCancelledError) {
          throw err;
        }

        const message = getErrorMessage(err, "Segment transfer failed");
        const recoverable =
          options.reconnect &&
          isRecoverableTransferError(err) &&
          attempts < SEGMENT_MAX_ATTEMPTS;

        pluginCtx().log.error(
          `Transfer segment failed: ${transferId} segment ${segmentIndex} (offset=${offset}, len=${segLen}, attempt=${attempts + 1}/${SEGMENT_MAX_ATTEMPTS}, recoverable=${recoverable})`,
          err as Error,
        );

        if (!recoverable || !options.reconnect) {
          throw new Error(
            `Segment ${segmentIndex} failed at offset ${offset}: ${message}`,
          );
        }

        attempts += 1;
        await closeTransferHandlesSafe(currentHandles);

        await dropTransferSides(options.reconnect, attempts, message);
        const { sourceSftp, destSftp } = await openTransferSides(
          options.reconnect,
        );

        // Bytes past the segment start may have holes, so copy it again.
        options.onResumeOffset?.(offset);
        segLen = Math.min(SFTP_XFER_SEGMENT_SIZE, fileSize - offset);
        currentHandles = await openTransferFileHandles(
          sourceSftp,
          destSftp,
          sourcePath,
          destPath,
          true,
        );
      }
    }
  }

  return currentHandles;
}

async function runFastSftpCopySegmentedParallel(
  fileSize: number,
  options: PipelinedXferOptions & { reconnect: TransferReconnectContext },
  parallel: number,
  sourceReadClock: ReturnType<typeof createHopWallClock>,
  destWriteClock: ReturnType<typeof createHopWallClock>,
  sourcePath: string,
  destPath: string,
): Promise<void> {
  const transferId = options.transferId;
  const initialOffset = options.initialOffset ?? 0;
  const { reconnect } = options;

  const finished = finishedSegments(transferId, destPath);
  const jobs = buildSegmentCopyJobs(
    fileSize,
    initialOffset,
    initialOffset,
  ).filter((job) => !finished.has(job.segmentIndex));
  if (jobs.length === 0) {
    options.onResumeOffset?.(fileSize);
    return;
  }

  pluginCtx().log.info(
    `Starting parallel segment transfer: ${transferId} (parallel=${parallel}, segmentJobs=${jobs.length}, fileSize=${fileSize}, resumeOffset=${initialOffset})`,
  );

  // Lanes write one file out of order, so count finished segments and the
  // bytes in flight, never the destination size.
  let doneBytes = fileSize - jobs.reduce((sum, job) => sum + job.length, 0);
  const laneBytes = new Map<number, number>();
  const reportProgress = () => {
    let bytes = doneBytes;
    for (const n of laneBytes.values()) bytes += n;
    options.onResumeOffset?.(Math.min(bytes, fileSize));
  };
  reportProgress();

  let nextJobIndex = 0;
  // One lane that gave up ends the others, or they go on writing to the file
  // while it is copied again.
  let gaveUp = false;
  const shouldAbort = () => gaveUp || !!options.shouldAbort?.();

  const runSegmentJob = async (
    job: SegmentCopyJob,
    workerId: number,
  ): Promise<void> => {
    const lane = `:p${workerId}`;
    let attempts = 0;

    while (true) {
      if (shouldAbort()) throw new TransferCancelledError();

      pluginCtx().log.info(
        `Transfer segment started: ${transferId} segment ${job.segmentIndex} lane ${workerId} (offset=${job.offset}, len=${job.length}, attempt=${attempts + 1})`,
      );

      let laneHandles: TransferFileHandles | undefined;
      try {
        const sides = await openTransferSides(reconnect, lane);
        // The first open already created the file; truncating here would wipe
        // what the other lanes wrote.
        laneHandles = await openTransferFileHandles(
          sides.sourceSftp,
          sides.destSftp,
          sourcePath,
          destPath,
          true,
        );
        await runFastSftpCopy(
          laneHandles.sourceSftp,
          laneHandles.srcHandle,
          laneHandles.destSftp,
          laneHandles.dstHandle,
          job.length,
          job.offset,
          {
            ...options,
            shouldAbort,
            segmentIndex: job.segmentIndex,
            onProgress: (bytes) => {
              laneBytes.set(workerId, (laneBytes.get(workerId) ?? 0) + bytes);
              reportProgress();
            },
          },
          sourceReadClock,
          destWriteClock,
        );

        pluginCtx().log.info(
          `Transfer segment completed: ${transferId} segment ${job.segmentIndex} lane ${workerId} (offset=${job.offset}, len=${job.length})`,
        );

        await closeTransferHandlesSafe(laneHandles);
        laneBytes.delete(workerId);
        doneBytes += job.length;
        confirmSegment(
          transferId,
          destPath,
          job.segmentIndex,
          SFTP_XFER_SEGMENT_SIZE,
          fileSize,
        );
        reportProgress();
        return;
      } catch (err) {
        await closeTransferHandlesSafe(laneHandles);
        laneBytes.delete(workerId);
        reportProgress();

        if (err instanceof TransferCancelledError) {
          throw err;
        }

        const message = getErrorMessage(err, "Segment transfer failed");
        const recoverable =
          isRecoverableTransferError(err) && attempts < SEGMENT_MAX_ATTEMPTS;

        pluginCtx().log.error(
          `Transfer segment failed: ${transferId} segment ${job.segmentIndex} lane ${workerId} (offset=${job.offset}, len=${job.length}, attempt=${attempts + 1}/${SEGMENT_MAX_ATTEMPTS}, recoverable=${recoverable})`,
          err as Error,
        );

        if (!recoverable) {
          throw new Error(
            `Segment ${job.segmentIndex} failed at offset ${job.offset}: ${message}`,
          );
        }

        attempts += 1;
        await dropTransferSides(reconnect, attempts, message, lane);
      }
    }
  };

  const runWorker = async (workerId: number) => {
    try {
      while (nextJobIndex < jobs.length) {
        await runSegmentJob(jobs[nextJobIndex++], workerId);
      }
    } catch (err) {
      const first = !gaveUp;
      gaveUp = true;
      if (first) throw err;
    } finally {
      closeTransferSides(reconnect, `:p${workerId}`);
    }
  };

  const lanes = await Promise.allSettled(
    Array.from({ length: parallel }, (_, workerId) => runWorker(workerId)),
  );
  const failed = lanes.find((lane) => lane.status === "rejected");
  if (failed) throw failed.reason;
}

async function probeDestResumeOffset(
  destSftp: TransferSides["destSftp"],
  destPath: string,
  fileSize: number,
): Promise<number> {
  try {
    const destStat = await promisifySftpStat(destSftp, destPath);
    return Math.min(destStat.size, fileSize);
  } catch {
    return 0;
  }
}

async function pipelinedSftpFile(
  sides: Pick<TransferSides, "sourceSftp" | "destSftp">,
  sourcePath: string,
  destPath: string,
  fileSize: number,
  options: PipelinedXferOptions,
): Promise<PipelinedXferStats> {
  const { transferId, reconnect } = options;
  const lanes = reconnect
    ? clampParallelSegmentCount(options.parallelSegmentCount)
    : 1;
  const sourceReadClock = createHopWallClock();
  const destWriteClock = createHopWallClock();
  let { sourceSftp, destSftp } = sides;
  let handles: TransferFileHandles | null = null;

  const copyOnce = async (): Promise<void> => {
    const destSize = await probeDestResumeOffset(destSftp, destPath, fileSize);
    if (destSize === 0) forgetConfirmed(transferId, destPath);
    const resumeOffset = safeResumeOffset(transferId, destPath, destSize);
    options.onResumeOffset?.(resumeOffset);
    if (fileSize > 0 && resumeOffset >= fileSize) return;
    if (resumeOffset > 0) {
      pluginCtx().log.info(
        `Resuming transfer from destination size: ${transferId} (resumeOffset=${resumeOffset}, fileSize=${fileSize})`,
      );
    }

    // This also creates a file that has nothing in it.
    handles = await openTransferFileHandles(
      sourceSftp,
      destSftp,
      sourcePath,
      destPath,
      resumeOffset > 0 || finishedSegments(transferId, destPath).size > 0,
    );
    if (fileSize === 0) return;

    const at = { ...options, initialOffset: resumeOffset };
    if (fileSize <= SFTP_XFER_SEGMENT_THRESHOLD) {
      await runFastSftpCopy(
        handles.sourceSftp,
        handles.srcHandle,
        handles.destSftp,
        handles.dstHandle,
        fileSize - resumeOffset,
        resumeOffset,
        options,
        sourceReadClock,
        destWriteClock,
      );
    } else if (reconnect && lanes > 1) {
      await runFastSftpCopySegmentedParallel(
        fileSize,
        { ...at, reconnect },
        lanes,
        sourceReadClock,
        destWriteClock,
        sourcePath,
        destPath,
      );
    } else {
      handles = await runFastSftpCopySegmentedSequential(
        handles,
        fileSize,
        at,
        sourceReadClock,
        destWriteClock,
        sourcePath,
        destPath,
      );
    }
    confirmBytes(transferId, destPath, fileSize);
  };

  const copyWithRetry = async (): Promise<void> => {
    for (let attempt = 1; ; attempt++) {
      try {
        if (attempt > 1 && reconnect) {
          ({ sourceSftp, destSftp } = await openTransferSides(reconnect));
        }
        return await copyOnce();
      } catch (err) {
        if (err instanceof TransferCancelledError) throw err;
        const again =
          !!reconnect &&
          isRecoverableTransferError(err) &&
          attempt <= COPY_MAX_ATTEMPTS;
        pluginCtx().log.error(
          `Transfer copy attempt failed: ${transferId} (attempt=${attempt}, recoverable=${again}, parallelLanes=${lanes})`,
          err as Error,
        );
        if (!again) throw err;
        await closeTransferHandlesSafe(handles);
        await dropTransferSides(
          reconnect,
          attempt,
          getErrorMessage(err, "copy failed"),
        );
      }
    }
  };

  try {
    await new Promise<void>((resolve, reject) => {
      if (transferId) {
        activeXferControls.set(transferId, {
          abort: reject,
          closeResources: () => closeTransferHandlesSafe(handles),
        });
      }
      copyWithRetry().then(resolve, reject);
    });
  } finally {
    if (transferId) activeXferControls.delete(transferId);
    await closeTransferHandlesSafe(handles);
  }

  return {
    bytes: fileSize,
    sourceReadSpanMs: hopSpanMs(sourceReadClock),
    destWriteSpanMs: hopSpanMs(destWriteClock),
  };
}

/**
 * Lets the transfer be paused until the returned function runs. A copy of many
 * files holds it over the whole loop, so a pause outlives the current file.
 */
export function holdPauseGate(transferId: string): () => void {
  let gate = pauseGates.get(transferId);
  if (!gate) {
    gate = new TransferPause();
    pauseGates.set(transferId, gate);
    setTransferPausable(transferId, true);
  }
  const held = gate;
  held.readers++;
  return () => {
    if (--held.readers > 0) return;
    held.set(false);
    pauseGates.delete(transferId);
    setTransferPausable(transferId, false);
  };
}

/** Copies one file. onBytes gets how much of it is there. */
export async function transferFileData({
  sides,
  sourcePath,
  destPath,
  fileSize,
  onBytes,
  reconnect,
  shouldAbort,
  parallelSegmentCount,
}: {
  sides: Pick<TransferSides, "sourceSftp" | "destSftp">;
  sourcePath: string;
  destPath: string;
  fileSize: number;
  onBytes?: (bytes: number) => void;
  /** Left out for a copy that is not a transfer of its own. */
  reconnect?: TransferReconnectContext;
  shouldAbort?: () => boolean;
  parallelSegmentCount?: number;
}): Promise<PipelinedXferStats> {
  const transferId = reconnect?.transferId;
  const profileKey = reconnect?.profileKey;
  const tuning = selectTransferTuning(
    fileSize,
    profileKey ? getTransferProfile(profileKey) : undefined,
    parallelSegmentCount,
  );
  const stop =
    shouldAbort ??
    (transferId ? createTransferShouldAbort(transferId) : undefined);
  const owner = transferId && activeTransfers.get(transferId)?.userId;
  const flow = owner ? speedLimits.flow(owner, transferId) : undefined;
  let bytes = 0;

  if (transferId) {
    updateTransfer(transferId, {
      parallelSegmentCount: tuning.parallelSegmentCount,
    });
  }

  const startedAt = Date.now();
  const recordProfile = (copied: number, failed: boolean) => {
    if (!shouldProfile || !profileKey) return;
    recordTransferProfile(profileKey, {
      bytes: copied,
      durationMs: Math.max(1, Date.now() - startedAt),
      lanes: tuning.parallelSegmentCount,
      pipelineConcurrency: tuning.pipelineConcurrency,
      failed,
    });
  };
  // A limited copy says nothing about how fast the line is.
  const shouldProfile =
    fileSize >= SFTP_XFER_SEGMENT_THRESHOLD && !(await flow?.limited());
  pluginCtx().log.info(
    `Selected adaptive transfer tuning: ${transferId} (fileSize=${fileSize}, parallelSegmentCount=${tuning.parallelSegmentCount}, pipelineConcurrency=${tuning.pipelineConcurrency}, explicitParallelOverride=${parallelSegmentCount !== undefined})`,
  );
  const letGo = transferId ? holdPauseGate(transferId) : undefined;
  try {
    // Always over SFTP: a host on this machine's address can still be a
    // container, VM or another user, so its files are not this disk's files.
    const stats = await pipelinedSftpFile(
      sides,
      sourcePath,
      destPath,
      fileSize,
      {
        onProgress: (more) => onBytes?.((bytes += more)),
        onResumeOffset: (offset) => onBytes?.((bytes = offset)),
        shouldAbort: stop,
        transferId,
        reconnect,
        flow,
        parallelSegmentCount: tuning.parallelSegmentCount,
        pipelineConcurrency: tuning.pipelineConcurrency,
      },
    );
    if (!(await flow?.limited())) recordProfile(stats.bytes, false);
    // A small file can be read whole before a pause bites; hold here then.
    const waiting = transferId && pauseGates.get(transferId)?.waiting;
    if (waiting) {
      await waiting;
      if (stop?.()) throw new TransferCancelledError();
    }
    return stats;
  } catch (err) {
    recordProfile(0, true);
    throw err;
  } finally {
    flow?.close();
    letGo?.();
  }
}
