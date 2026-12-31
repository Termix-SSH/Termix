import { Readable } from "node:stream";
import type { SFTPWrapper } from "ssh2";
import {
  promisifySftpClose,
  promisifySftpOpen,
  promisifySftpStat,
  SFTP_OPEN_READ,
} from "./sftp-promisify.js";

/** Used when the server's read limit is unknown. */
const DEFAULT_CHUNK_SIZE = 32 * 1024;
/** OpenSSH serves ~254 KiB per READ. */
const MAX_CHUNK_SIZE = 256 * 1024;
const MAX_REQUESTS = 32;
const MAX_READ_AHEAD = 2 * 1024 * 1024;

/**
 * ssh2 splits a READ longer than its negotiated limit into serial follow-up
 * requests, so chunks never exceed it.
 */
function chunkSizeFor(sftp: SFTPWrapper): number {
  const maxReadLen = (sftp as unknown as { _maxReadLen?: number })._maxReadLen;
  if (!maxReadLen || !Number.isFinite(maxReadLen) || maxReadLen <= 0)
    return DEFAULT_CHUNK_SIZE;
  return Math.min(Math.floor(maxReadLen), MAX_CHUNK_SIZE);
}

/**
 * Sliding read-ahead window; chunks keep file order even if replies arrive out of order.
 * `start` skips the first bytes, for a resumed download.
 */
export function createDownloadStream(
  sftp: SFTPWrapper,
  path: string,
  size: number,
  start = 0,
): Readable {
  const chunkSize = chunkSizeFor(sftp);
  const concurrency = Math.min(
    MAX_REQUESTS,
    Math.floor(MAX_READ_AHEAD / chunkSize),
  );
  const stream = Readable.from(readFile(), {
    objectMode: false,
    highWaterMark: chunkSize,
  });
  return stream;

  async function readChunk(handle: Buffer, position: number, length: number) {
    const buffer = Buffer.allocUnsafe(length);
    let offset = 0;
    while (offset < length && !stream.destroyed) {
      const bytesRead = await new Promise<number>((resolve, reject) => {
        sftp.read(
          handle,
          buffer,
          offset,
          length - offset,
          position + offset,
          (err, bytes) => (err ? reject(err) : resolve(bytes)),
        );
      });
      if (bytesRead === 0)
        throw new Error("File ended before the advertised size");
      offset += bytesRead;
    }
    return buffer;
  }

  async function* readFile() {
    if (stream.destroyed) return;
    const handle = await promisifySftpOpen(sftp, path, SFTP_OPEN_READ, 0o666);
    const window: Promise<Buffer>[] = [];
    let failed = false;
    let position = start;
    const fill = () => {
      while (
        window.length < concurrency &&
        position < size &&
        !failed &&
        !stream.destroyed
      ) {
        const length = Math.min(chunkSize, size - position);
        const read = readChunk(handle, position, length);
        // A failure stops new reads; the error surfaces when it reaches the head.
        read.catch(() => {
          failed = true;
        });
        window.push(read);
        position += length;
      }
    };
    try {
      fill();
      while (window.length > 0) {
        const chunk = await window.shift()!;
        if (stream.destroyed) return;
        // Refill before yielding so reads overlap with the consumer.
        fill();
        yield chunk;
      }
    } finally {
      // Settle all reads before closing the shared handle after an error.
      await Promise.allSettled(window);
      // Everything is read by now, so a failed close changes nothing.
      await promisifySftpClose(sftp, handle).catch(() => {});
    }
  }
}

/**
 * A whole file, with many reads in flight. sftp.createReadStream waits for each
 * read, which is slow on a far host.
 */
export async function createFileReadStream(
  sftp: SFTPWrapper,
  path: string,
): Promise<Readable> {
  const { size } = await promisifySftpStat(sftp, path);
  // Files under /proc say 0 and still have content.
  return size > 0
    ? createDownloadStream(sftp, path, size)
    : sftp.createReadStream(path);
}
