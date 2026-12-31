import type { TransferReconnectContext } from "./transfer-sessions.js";
import {
  type SFTPWrapper,
  pauseGates,
  updateTransfer,
} from "./transfer-state.js";
import type { Flow } from "./speed-limit.js";
import {
  promisifySftpOpen,
  SFTP_OPEN_READ,
  SFTP_OPEN_WRITE_RESUME,
  SFTP_OPEN_WRITE,
  promisifySftpClose,
} from "./sftp-promisify.js";
import {
  createHopWallClock,
  createThrottledProgress,
  noteHopStart,
  noteHopEnd,
} from "./transfer-stats.js";
import {
  TransferCancelledError,
  TransferStalledError,
} from "./transfer-errors.js";

/** OpenSSH SFTP max packet payload is ~256 KiB; larger chunks cut round-trips. */
const SFTP_XFER_CHUNK_SIZE = 256 * 1024;
/** Pipelined in-flight READ requests per leg (ssh2 fastGet/fastPut default is 64). */
const SFTP_XFER_CONCURRENCY = 32;
const TRANSFER_HANDLE_CLOSE_TIMEOUT_MS = 2500;

export async function closeTransferHandlesSafe(
  handles: TransferFileHandles | null | undefined,
): Promise<void> {
  if (!handles) return;
  await Promise.race([
    handles.close(),
    new Promise<void>((resolve) =>
      setTimeout(resolve, TRANSFER_HANDLE_CLOSE_TIMEOUT_MS),
    ),
  ]).catch(() => {});
}

export interface PipelinedXferOptions {
  initialOffset?: number;
  parallelSegmentCount?: number;
  pipelineConcurrency?: number;
  onProgress?: (bytes: number) => void;
  shouldAbort?: () => boolean;
  transferId?: string;
  segmentIndex?: number;
  reconnect?: TransferReconnectContext;
  onResumeOffset?: (offset: number) => void;
  flow?: Flow;
}

export interface TransferFileHandles {
  sourceSftp: SFTPWrapper;
  destSftp: SFTPWrapper;
  srcHandle: Buffer;
  dstHandle: Buffer;
  close: () => Promise<void>;
}

export async function openTransferFileHandles(
  sourceSftp: SFTPWrapper,
  destSftp: SFTPWrapper,
  sourcePath: string,
  destPath: string,
  resume: boolean,
): Promise<TransferFileHandles> {
  const srcHandle = await promisifySftpOpen(
    sourceSftp,
    sourcePath,
    SFTP_OPEN_READ,
    0o666,
  );
  const dstHandle = await promisifySftpOpen(
    destSftp,
    destPath,
    resume ? SFTP_OPEN_WRITE_RESUME : SFTP_OPEN_WRITE,
    0o600,
  ).catch(async (error) => {
    await promisifySftpClose(sourceSftp, srcHandle).catch(() => {});
    throw error;
  });

  return {
    sourceSftp,
    destSftp,
    srcHandle,
    dstHandle,
    close: async () => {
      await promisifySftpClose(sourceSftp, srcHandle).catch(() => {});
      await promisifySftpClose(destSftp, dstHandle).catch(() => {});
    },
  };
}

interface SegmentRange {
  offset: number;
  length: number;
}

interface HopClocks {
  read: ReturnType<typeof createHopWallClock>;
  write: ReturnType<typeof createHopWallClock>;
}

/**
 * Parallel SFTP copy using the same scheduling model as ssh2's fastXfer.
 * Scoped to the given range of the file so callers can reset
 * scheduler state between segments on large files.
 */
export async function runFastSftpCopy(
  { sourceSftp, srcHandle, destSftp, dstHandle }: TransferFileHandles,
  { offset: fileBaseOffset, length: byteLength }: SegmentRange,
  options: PipelinedXferOptions,
  { read: sourceReadClock, write: destWriteClock }: HopClocks,
): Promise<void> {
  let concurrency = options.pipelineConcurrency ?? SFTP_XFER_CONCURRENCY;
  let chunkSize = SFTP_XFER_CHUNK_SIZE;
  let bufsize = chunkSize * concurrency;
  while (bufsize > byteLength && concurrency > 1) {
    bufsize -= chunkSize;
    concurrency -= 1;
  }
  if (byteLength <= chunkSize) {
    chunkSize = byteLength;
    concurrency = 1;
    bufsize = byteLength;
  }

  const readbuf = Buffer.alloc(bufsize);
  const progress = createThrottledProgress(options.onProgress);
  let lastActivity = Date.now();
  let stallTimer: ReturnType<typeof setInterval> | undefined;

  await new Promise<void>((resolve, reject) => {
    let finished = false;
    let hadError = false;
    let pdst = 0;
    let total = 0;
    /** Reads that wait for the speed limit. */
    let held = 0;

    const fail = (err: Error) => {
      if (hadError) return;
      hadError = true;
      finished = true;
      progress.flush();
      reject(err);
    };

    const succeed = () => {
      if (finished) return;
      finished = true;
      progress.flush();
      resolve();
    };

    stallTimer = setInterval(() => {
      if (finished) return;
      if (options.shouldAbort?.()) {
        fail(new TransferCancelledError());
        return;
      }
      if (options.transferId && pauseGates.get(options.transferId)?.waiting) {
        lastActivity = Date.now();
        return;
      }
      if (held > 0) {
        lastActivity = Date.now();
        if (options.transferId)
          updateTransfer(options.transferId, { lastActivityAt: lastActivity });
        return;
      }
      if (Date.now() - lastActivity > 45000) {
        fail(
          new TransferStalledError(
            fileBaseOffset + total,
            options.segmentIndex,
          ),
        );
      }
    }, 10000);

    const onread = (
      err: Error | undefined,
      nb: number,
      _data: Buffer | undefined,
      localDstPos: number,
      datapos: number,
      origChunkLen: number,
    ) => {
      if (err) {
        fail(err);
        return;
      }
      if (options.shouldAbort?.()) {
        fail(new TransferCancelledError());
        return;
      }
      if (nb === 0) {
        fail(new Error("The source got shorter while it was copied"));
        return;
      }

      noteHopStart(destWriteClock);
      destSftp.write(
        dstHandle,
        readbuf,
        datapos,
        nb,
        fileBaseOffset + localDstPos,
        (writeErr: Error | null | undefined) => {
          noteHopEnd(destWriteClock);
          if (writeErr) {
            fail(writeErr);
            return;
          }

          total += nb;
          progress.add(nb);
          lastActivity = Date.now();

          if (options.shouldAbort?.()) {
            fail(new TransferCancelledError());
            return;
          }

          if (nb < origChunkLen) {
            singleRead(datapos, localDstPos + nb, origChunkLen - nb);
            return;
          }

          if (total >= byteLength) {
            succeed();
            return;
          }

          if (pdst >= byteLength) {
            return;
          }

          const chunk = Math.min(chunkSize, byteLength - pdst);
          singleRead(datapos, pdst, chunk);
          pdst += chunk;
        },
      );
    };

    const makeCb =
      (psrc: number, localFilePos: number, chunk: number) =>
      (err: Error | undefined, nb?: number, data?: Buffer) => {
        onread(err, nb ?? 0, data, localFilePos, psrc, chunk);
      };

    const singleRead = (
      psrc: number,
      localFilePos: number,
      chunk: number,
      paid = false,
    ) => {
      if (options.shouldAbort?.()) {
        fail(new TransferCancelledError());
        return;
      }
      if (finished) return;
      const waiting =
        options.transferId && pauseGates.get(options.transferId)?.waiting;
      if (waiting) {
        void waiting.then(() => {
          lastActivity = Date.now();
          singleRead(psrc, localFilePos, chunk, paid);
        });
        return;
      }
      const turn = paid
        ? undefined
        : options.flow?.take(
            chunk,
            () => !finished && !options.shouldAbort?.(),
          );
      if (turn) {
        held += 1;
        void turn.then(() => {
          held -= 1;
          lastActivity = Date.now();
          singleRead(psrc, localFilePos, chunk, true);
        });
        return;
      }
      noteHopStart(sourceReadClock);
      sourceSftp.read(
        srcHandle,
        readbuf,
        psrc,
        chunk,
        fileBaseOffset + localFilePos,
        (err, nb, data) => {
          noteHopEnd(sourceReadClock);
          makeCb(psrc, localFilePos, chunk)(err, nb, data);
        },
      );
    };

    const startReads = () => {
      let reads = 0;
      let psrc = 0;
      while (pdst < byteLength && reads < concurrency) {
        const chunk = Math.min(chunkSize, byteLength - pdst);
        singleRead(psrc, pdst, chunk);
        psrc += chunk;
        pdst += chunk;
        reads += 1;
      }
    };

    startReads();
  }).finally(() => {
    if (stallTimer) clearInterval(stallTimer);
  });
}
