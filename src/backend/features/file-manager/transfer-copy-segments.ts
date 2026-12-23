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
  createEmptyXferStats,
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
  confirmSegment,
  safeResumeOffset,
} from "./transfer-confirmed.js";
import { getErrorMessage } from "../../utils/error-message.js";
import {
  resetDedicatedTransferSessions,
  TRANSFER_SESSION_RESET_DELAYS_MS,
  closeAllTransferSessions,
  type TransferReconnectContext,
} from "./transfer-sessions.js";
import {
  type SSHSessionLike,
  type SFTPWrapper,
  updateTransfer,
  activeTransfers,
  type ActiveXferControl,
  activeXferControls,
  pauseGates,
} from "./transfer-state.js";
import {
  finalizeStreamTransferIfDestAtSize,
  probeDestResumeOffset,
} from "./transfer-hung.js";
import {
  promisifySftpOpen,
  SFTP_OPEN_READ,
  promisifySftpFstat,
  promisifySftpClose,
} from "./sftp-promisify.js";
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
/** Per-segment attempts before giving up (sequential and parallel). */
const SFTP_SEQUENTIAL_SEGMENT_MAX_ATTEMPTS = 4;
/** Per-lane attempts in parallel mode (each opens a fresh lane SSH pair quickly). */
const SFTP_PARALLEL_SEGMENT_MAX_ATTEMPTS = 4;
/** Full copy restarts after segment exhaustion. */
const SFTP_SEQUENTIAL_COPY_MAX_ATTEMPTS = 2;
const SFTP_PARALLEL_COPY_MAX_ATTEMPTS = 2;

async function runFastSftpCopySegmented(
  handles: TransferFileHandles,
  fileSize: number,
  options: PipelinedXferOptions,
  sourceReadClock: ReturnType<typeof createHopWallClock>,
  destWriteClock: ReturnType<typeof createHopWallClock>,
  sourcePath: string,
  destPath: string,
): Promise<TransferFileHandles> {
  const parallel = clampParallelSegmentCount(options.parallelSegmentCount);
  if (parallel > 1 && options.reconnect) {
    return runFastSftpCopySegmentedParallel(
      handles,
      fileSize,
      { ...options, parallelSegmentCount: parallel },
      sourceReadClock,
      destWriteClock,
      sourcePath,
      destPath,
    );
  }
  return runFastSftpCopySegmentedSequential(
    handles,
    fileSize,
    options,
    sourceReadClock,
    destWriteClock,
    sourcePath,
    destPath,
  );
}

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
          attempts < SFTP_SEQUENTIAL_SEGMENT_MAX_ATTEMPTS;

        pluginCtx().log.error(
          `Transfer segment failed: ${transferId} segment ${segmentIndex} (offset=${offset}, len=${segLen}, attempt=${attempts + 1}/${SFTP_SEQUENTIAL_SEGMENT_MAX_ATTEMPTS}, recoverable=${recoverable})`,
          err as Error,
        );

        if (!recoverable || !options.reconnect) {
          throw new Error(
            `Segment ${segmentIndex} failed at offset ${offset}: ${message}`,
          );
        }

        attempts += 1;
        await closeTransferHandlesSafe(currentHandles);

        const { sourceSftp, destSftp } = await resetDedicatedTransferSessions(
          options.reconnect,
          attempts,
          message,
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

interface WorkerSessionCache {
  sourceSession: SSHSessionLike;
  destSession: SSHSessionLike;
  sourceSftp: SFTPWrapper;
  destSftp: SFTPWrapper;
}

async function runFastSftpCopySegmentedParallel(
  handles: TransferFileHandles,
  fileSize: number,
  options: PipelinedXferOptions,
  sourceReadClock: ReturnType<typeof createHopWallClock>,
  destWriteClock: ReturnType<typeof createHopWallClock>,
  sourcePath: string,
  destPath: string,
): Promise<TransferFileHandles> {
  const transferId = options.transferId;
  const parallel = clampParallelSegmentCount(options.parallelSegmentCount);
  const initialOffset = options.initialOffset ?? 0;
  const reconnect = options.reconnect!;

  const finished = finishedSegments(transferId, destPath);
  const jobs = buildSegmentCopyJobs(
    fileSize,
    initialOffset,
    initialOffset,
  ).filter((job) => !finished.has(job.segmentIndex));
  if (jobs.length === 0) {
    options.onResumeOffset?.(fileSize);
    return handles;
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
    bytes = Math.min(bytes, fileSize);
    options.onResumeOffset?.(bytes);
    if (transferId) updateTransfer(transferId, { bytesTransferred: bytes });
  };
  updateTransfer(transferId ?? "", { parallelSegmentCount: parallel });
  reportProgress();

  let nextJobIndex = 0;
  const workerCaches = new Map<number, WorkerSessionCache>();

  const resetParallelLane = async (
    workerId: number,
    attempt: number,
    reason: string,
  ): Promise<void> => {
    pluginCtx().log.warn(
      `Resetting parallel transfer lane (fresh SSH session): ${reconnect.transferId} lane ${workerId} (attempt=${attempt}, reason=${reason})`,
    );
    workerCaches.delete(workerId);
    reconnect.deps.closeDedicatedTransferSession(
      `${reconnect.dedicatedSourceSessionId}:p${workerId}`,
    );
    reconnect.deps.closeDedicatedTransferSession(
      `${reconnect.dedicatedDestSessionId}:p${workerId}`,
    );
    const delayMs =
      TRANSFER_SESSION_RESET_DELAYS_MS[
        Math.min(attempt - 1, TRANSFER_SESSION_RESET_DELAYS_MS.length - 1)
      ] ?? 3000;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  };

  const ensureWorkerSessions = async (
    workerId: number,
  ): Promise<WorkerSessionCache> => {
    const cached = workerCaches.get(workerId);
    if (cached) return cached;

    const srcId = `${reconnect.dedicatedSourceSessionId}:p${workerId}`;
    const dstId = `${reconnect.dedicatedDestSessionId}:p${workerId}`;
    const sourceSession = await reconnect.deps.openDedicatedTransferSession(
      reconnect.browseSourceSessionId,
      srcId,
      reconnect.userId,
      reconnect.transferId,
      { allowBrowseDisconnected: true },
    );
    const destSession = await reconnect.deps.openDedicatedTransferSession(
      reconnect.browseDestSessionId,
      dstId,
      reconnect.userId,
      reconnect.transferId,
      { allowBrowseDisconnected: true },
    );
    const sourceSftp = await reconnect.deps.getSessionSftp(sourceSession);
    const destSftp = await reconnect.deps.getSessionSftp(destSession);
    const entry: WorkerSessionCache = {
      sourceSession,
      destSession,
      sourceSftp,
      destSftp,
    };
    workerCaches.set(workerId, entry);
    return entry;
  };

  const runSegmentJob = async (
    job: SegmentCopyJob,
    workerId: number,
  ): Promise<void> => {
    let attempts = 0;

    while (true) {
      if (options.shouldAbort?.()) {
        throw new TransferCancelledError();
      }

      pluginCtx().log.info(
        `Transfer segment started: ${transferId} segment ${job.segmentIndex} lane ${workerId} (offset=${job.offset}, len=${job.length}, attempt=${attempts + 1})`,
      );

      const { sourceSftp, destSftp } = await ensureWorkerSessions(workerId);
      // The first open already created the file; truncating here would wipe
      // what the other lanes wrote.
      const laneHandles = await openTransferFileHandles(
        sourceSftp,
        destSftp,
        sourcePath,
        destPath,
        true,
      );

      try {
        await runFastSftpCopy(
          laneHandles.sourceSftp,
          laneHandles.srcHandle,
          laneHandles.destSftp,
          laneHandles.dstHandle,
          job.length,
          job.offset,
          {
            ...options,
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
          isRecoverableTransferError(err) &&
          attempts < SFTP_PARALLEL_SEGMENT_MAX_ATTEMPTS;

        pluginCtx().log.error(
          `Transfer segment failed: ${transferId} segment ${job.segmentIndex} lane ${workerId} (offset=${job.offset}, len=${job.length}, attempt=${attempts + 1}/${SFTP_PARALLEL_SEGMENT_MAX_ATTEMPTS}, recoverable=${recoverable})`,
          err as Error,
        );

        if (!recoverable) {
          if (
            transferId &&
            (await finalizeStreamTransferIfDestAtSize(
              transferId,
              handles.destSftp,
              destPath,
              fileSize,
            ))
          ) {
            return;
          }
          throw new Error(
            `Segment ${job.segmentIndex} failed at offset ${job.offset}: ${message}`,
          );
        }

        attempts += 1;
        await resetParallelLane(workerId, attempts, message);
      }
    }
  };

  const runWorker = async (workerId: number) => {
    while (true) {
      if (options.shouldAbort?.()) {
        throw new TransferCancelledError();
      }

      const jobIndex = nextJobIndex;
      nextJobIndex += 1;
      if (jobIndex >= jobs.length) {
        return;
      }

      await runSegmentJob(jobs[jobIndex], workerId);
    }
  };

  try {
    await Promise.all(
      Array.from({ length: parallel }, (_, workerId) => runWorker(workerId)),
    );
  } finally {
    workerCaches.clear();
    for (let i = 0; i < parallel; i++) {
      reconnect.deps.closeDedicatedTransferSession(
        `${reconnect.dedicatedSourceSessionId}:p${i}`,
      );
      reconnect.deps.closeDedicatedTransferSession(
        `${reconnect.dedicatedDestSessionId}:p${i}`,
      );
    }
  }

  options.onResumeOffset?.(fileSize);
  return handles;
}

async function pipelinedSftpFile(
  sourceSftp: SFTPWrapper,
  destSftp: SFTPWrapper,
  sourcePath: string,
  destPath: string,
  options: PipelinedXferOptions = {},
): Promise<PipelinedXferStats> {
  let fileSize = options.fileSize ?? 0;
  const stats = createEmptyXferStats();
  stats.destWriteKind = "sftp";

  let handles: TransferFileHandles | null = null;
  const transferId = options.transferId;

  try {
    if (!fileSize) {
      const srcProbe = await promisifySftpOpen(
        sourceSftp,
        sourcePath,
        SFTP_OPEN_READ,
        0o666,
      );
      try {
        const fstats = await promisifySftpFstat(sourceSftp, srcProbe);
        fileSize = fstats.size;
      } finally {
        await promisifySftpClose(sourceSftp, srcProbe).catch(() => {});
      }
    }
    if (fileSize <= 0) return stats;

    stats.bytes = fileSize;

    const sourceReadClock = createHopWallClock();
    const destWriteClock = createHopWallClock();

    const runCopyWithRetry = async (): Promise<void> => {
      let attempts = 0;
      let sftpSource = sourceSftp;
      let sftpDest = destSftp;
      const parallelLanes = clampParallelSegmentCount(
        options.parallelSegmentCount,
      );
      const isParallelCopy = parallelLanes > 1;
      const maxCopyAttempts = isParallelCopy
        ? SFTP_PARALLEL_COPY_MAX_ATTEMPTS
        : SFTP_SEQUENTIAL_COPY_MAX_ATTEMPTS;

      while (true) {
        const resumeOffset = safeResumeOffset(
          transferId,
          destPath,
          await probeDestResumeOffset(sftpDest, destPath, fileSize),
        );
        if (resumeOffset >= fileSize) {
          options.onResumeOffset?.(resumeOffset);
          return;
        }
        if (resumeOffset > 0) {
          options.onResumeOffset?.(resumeOffset);
          if (attempts === 0) {
            pluginCtx().log.info(
              `Resuming transfer from destination size: ${transferId} (resumeOffset=${resumeOffset}, fileSize=${fileSize})`,
            );
          }
        }

        try {
          if (handles) {
            await handles.close().catch(() => {});
          }
          handles = await openTransferFileHandles(
            sftpSource,
            sftpDest,
            sourcePath,
            destPath,
            resumeOffset > 0 || finishedSegments(transferId, destPath).size > 0,
          );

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
          } else {
            handles = await runFastSftpCopySegmented(
              handles,
              fileSize,
              { ...options, initialOffset: resumeOffset },
              sourceReadClock,
              destWriteClock,
              sourcePath,
              destPath,
            );
          }
          confirmBytes(transferId, destPath, fileSize);
          return;
        } catch (err) {
          if (err instanceof TransferCancelledError) {
            throw err;
          }

          const recoverable =
            options.reconnect &&
            isRecoverableTransferError(err) &&
            attempts < maxCopyAttempts;

          pluginCtx().log.error(
            `Transfer copy attempt failed: ${transferId} (attempt=${attempts + 1}/${maxCopyAttempts}, recoverable=${recoverable}${isParallelCopy ? `, parallelLanes=${parallelLanes}` : ""})`,
            err as Error,
          );

          if (!recoverable || !options.reconnect) {
            if (
              transferId &&
              (await finalizeStreamTransferIfDestAtSize(
                transferId,
                sftpDest,
                destPath,
                fileSize,
              ))
            ) {
              return;
            }
            throw err;
          }

          attempts += 1;
          await closeTransferHandlesSafe(handles);

          if (isParallelCopy) {
            closeAllTransferSessions(
              options.reconnect.deps,
              options.reconnect,
              parallelLanes,
            );
            const delayMs =
              TRANSFER_SESSION_RESET_DELAYS_MS[
                Math.min(
                  attempts - 1,
                  TRANSFER_SESSION_RESET_DELAYS_MS.length - 1,
                )
              ] ?? 3000;
            pluginCtx().log.warn(
              `Restarting parallel copy after segment exhaustion: ${transferId} (attempt=${attempts}, delayMs=${delayMs})`,
            );
            await new Promise((resolve) => setTimeout(resolve, delayMs));
          } else {
            const reset = await resetDedicatedTransferSessions(
              options.reconnect,
              attempts,
              getErrorMessage(err, "copy failed"),
            );
            sftpSource = reset.sourceSftp;
            sftpDest = reset.destSftp;
          }
        }
      }
    };

    if (transferId) {
      let abortFn: ((err: Error) => void) | null = null;
      const control: ActiveXferControl = {
        abort: (err) => abortFn?.(err),
        closeResources: async () => {
          await closeTransferHandlesSafe(handles);
        },
      };
      activeXferControls.set(transferId, control);

      try {
        await new Promise<void>((resolve, reject) => {
          abortFn = reject;
          runCopyWithRetry().then(resolve).catch(reject);
        });
      } finally {
        activeXferControls.delete(transferId);
      }
    } else {
      await runCopyWithRetry();
    }

    stats.sourceReadSpanMs = hopSpanMs(sourceReadClock);
    stats.destWriteSpanMs = hopSpanMs(destWriteClock);
  } finally {
    if (handles) {
      await handles.close().catch(() => {});
    }
  }

  return stats;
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

export async function transferFileData(
  sourceSftp: SFTPWrapper,
  destSftp: SFTPWrapper,
  destSession: SSHSessionLike,
  sourcePath: string,
  destPath: string,
  fileSize: number,
  onProgress?: (bytes: number) => void,
  shouldAbort?: () => boolean,
  transferId?: string,
  reconnect?: TransferReconnectContext,
  onResumeOffset?: (offset: number) => void,
  parallelSegmentCount?: number,
): Promise<PipelinedXferStats> {
  const tuning = selectTransferTuning(
    fileSize,
    reconnect?.profileKey
      ? getTransferProfile(reconnect.profileKey)
      : undefined,
    parallelSegmentCount,
  );
  const owner = transferId && activeTransfers.get(transferId)?.userId;
  const flow = owner ? speedLimits.flow(owner, transferId) : undefined;
  const pipeOptions: PipelinedXferOptions = {
    fileSize,
    onProgress,
    shouldAbort,
    transferId,
    reconnect,
    onResumeOffset,
    flow,
    parallelSegmentCount: tuning.parallelSegmentCount,
    pipelineConcurrency: tuning.pipelineConcurrency,
  };

  if (transferId) {
    updateTransfer(transferId, {
      parallelSegmentCount: tuning.parallelSegmentCount,
    });
  }

  const startedAt = Date.now();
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
      sourceSftp,
      destSftp,
      sourcePath,
      destPath,
      pipeOptions,
    );
    if (shouldProfile && reconnect?.profileKey && !(await flow?.limited())) {
      recordTransferProfile(reconnect.profileKey, {
        bytes: stats.bytes,
        durationMs: Math.max(1, Date.now() - startedAt),
        lanes: tuning.parallelSegmentCount,
        pipelineConcurrency: tuning.pipelineConcurrency,
        failed: false,
      });
    }
    // A small file can be read whole before a pause bites; hold here then.
    const waiting = transferId && pauseGates.get(transferId)?.waiting;
    if (waiting) {
      await waiting;
      if (shouldAbort?.()) throw new TransferCancelledError();
    }
    return stats;
  } catch (err) {
    if (shouldProfile && reconnect?.profileKey) {
      recordTransferProfile(reconnect.profileKey, {
        bytes: 0,
        durationMs: Math.max(1, Date.now() - startedAt),
        lanes: tuning.parallelSegmentCount,
        pipelineConcurrency: tuning.pipelineConcurrency,
        failed: true,
      });
    }
    throw err;
  } finally {
    flow?.close();
    letGo?.();
  }
}
