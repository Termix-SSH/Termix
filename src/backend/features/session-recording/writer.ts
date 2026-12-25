import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileHeader, sealFrame } from "./crypto.js";

/** Why a recording ends before its session does. */
export type CutShort =
  | "diskFull"
  | "tooSlow"
  | "failed"
  /** Termix stopped. */
  | "stopped"
  /** The page that uploads it went away. */
  | "lost";

export class RecordingError extends Error {
  constructor(
    readonly reason: CutShort,
    cause?: unknown,
  ) {
    super(`Recording stopped: ${reason}`, { cause });
  }
}

// One write per trailing edge, never one per chunk: that starved the libuv
// threadpool (issue #1049).
const FLUSH_MS = 300;
const FLUSH_BYTES = 1024 * 1024;
const FRAME_BYTES = 1024 * 1024;
/** Most a session may have waiting. A 4K screen fits a few times over. */
const MAX_WAITING = 64 * 1024 * 1024;
/** Left alone for the database and everything else on the disk. */
export const MIN_FREE_BYTES = 100 * 1024 * 1024;
const FREE_CHECK_BYTES = 16 * 1024 * 1024;

export interface WriterIo {
  freeBytes: (dir: string) => Promise<number>;
  append: (file: fs.FileHandle, data: Buffer) => Promise<void>;
}

export async function freeBytes(dir: string): Promise<number> {
  try {
    const { bavail, bsize } = await fs.statfs(dir);
    return bavail * bsize;
  } catch {
    // Some network folders can't tell.
    return Infinity;
  }
}

const REAL_IO: WriterIo = {
  freeBytes,
  append: async (file, data) => {
    await file.appendFile(data);
  },
};

export function failureReason(error: unknown): CutShort {
  if (error instanceof RecordingError) return error.reason;
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOSPC" || code === "EDQUOT" ? "diskFull" : "failed";
}

/**
 * One recording file. write() never waits: the data goes to disk in the
 * background, and what can't keep up or can't be written ends the recording,
 * never the session.
 */
export class RecordingFile {
  private waiting: string[] = [];
  private waitingSize = 0;
  private flushing: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private failed: CutShort | null = null;
  private closed = false;
  private untilFreeCheck = FREE_CHECK_BYTES;
  private readonly hash = crypto.createHash("sha256");
  /** Plain bytes written so far. */
  size = 0;
  private fileSize = 0;

  private constructor(
    private readonly file: fs.FileHandle,
    private readonly dir: string,
    private readonly key: Buffer | null,
    private readonly io: WriterIo,
    private readonly maxWaiting: number,
    private readonly onFail: (reason: CutShort) => void,
  ) {
    if (key) this.fileSize = fileHeader().length;
  }

  /** Throws a RecordingError when the file can't be made. */
  static async create(options: {
    path: string;
    key: Buffer | null;
    onFail: (reason: CutShort) => void;
    io?: Partial<WriterIo>;
    maxWaiting?: number;
  }): Promise<RecordingFile> {
    const io = { ...REAL_IO, ...options.io };
    const dir = path.dirname(options.path);
    let file: fs.FileHandle | null = null;
    try {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      if ((await io.freeBytes(dir)) < MIN_FREE_BYTES) {
        throw new RecordingError("diskFull");
      }
      // wx: never writes into a file or link that is already there.
      file = await fs.open(options.path, "wx", 0o600);
      if (options.key) await io.append(file, fileHeader());
    } catch (error) {
      if (file) {
        await file.close().catch(() => {});
        await fs.unlink(options.path).catch(() => {});
      }
      throw new RecordingError(failureReason(error), error);
    }
    return new RecordingFile(
      file,
      dir,
      options.key,
      io,
      options.maxWaiting ?? MAX_WAITING,
      options.onFail,
    );
  }

  write(data: string): void {
    if (this.closed || this.failed || !data) return;
    this.waiting.push(data);
    this.waitingSize += data.length;
    if (this.waitingSize > this.maxWaiting) {
      this.fail("tooSlow");
    } else if (this.waitingSize >= FLUSH_BYTES) {
      this.flush();
    } else {
      this.timer ??= setTimeout(() => this.flush(), FLUSH_MS);
    }
  }

  /** Resolves once everything so far is on disk, or the recording failed. */
  async settled(): Promise<void> {
    while (this.flushing || (this.waiting.length > 0 && !this.failed)) {
      this.flush();
      await this.flushing;
    }
  }

  /** Writes what is waiting and closes the file. */
  async close(): Promise<{ sha256: string; size: number }> {
    this.closed = true;
    await this.settled();
    // Half of a failed write would make the file look changed.
    if (this.failed) await this.file.truncate(this.fileSize).catch(() => {});
    await this.file.close().catch(() => {});
    return { sha256: this.hash.copy().digest("hex"), size: this.size };
  }

  private flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.flushing || this.failed || this.waiting.length === 0) return;
    this.flushing = this.drain()
      .catch((error) => this.fail(failureReason(error)))
      .finally(() => {
        this.flushing = null;
      });
  }

  private async drain(): Promise<void> {
    while (this.waiting.length > 0 && !this.failed) {
      const data = Buffer.from(this.waiting.join(""), "utf8");
      const taken = this.waitingSize;
      this.waiting = [];
      for (let at = 0; at < data.length; at += FRAME_BYTES) {
        const plain = data.subarray(at, at + FRAME_BYTES);
        await this.checkFree(plain.length);
        const bytes = this.key ? sealFrame(this.key, plain) : plain;
        await this.io.append(this.file, bytes);
        this.fileSize += bytes.length;
        this.hash.update(plain);
        this.size += plain.length;
      }
      // Counted until it is on disk, so a slow disk can't hide a pile up.
      this.waitingSize -= taken;
    }
  }

  private async checkFree(size: number): Promise<void> {
    this.untilFreeCheck -= size;
    if (this.untilFreeCheck > 0) return;
    this.untilFreeCheck = FREE_CHECK_BYTES;
    if ((await this.io.freeBytes(this.dir)) < MIN_FREE_BYTES) {
      throw new RecordingError("diskFull");
    }
  }

  private fail(reason: CutShort): void {
    if (this.failed) return;
    this.failed = reason;
    this.waiting = [];
    this.waitingSize = 0;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.onFail(reason);
  }

  get failure(): CutShort | null {
    return this.failed;
  }
}
