import fs from "node:fs";
import { encode, Status } from "../protocol.js";
import type { Output } from "./output.js";

const BLOB_SIZE = 6048;
const READ_AHEAD = 256 * 1024;
/** Blobs on their way to the page before one has to be taken. */
export const FIRST_WINDOW = 16;
const MIN_WINDOW = 4;
const MAX_WINDOW = 128;
/** Answers faster than this mean the connection can carry more. */
const QUICK_MS = 500;
/** Answers slower than this mean the file holds up the picture. */
const SLOW_MS = 1000;

/** Something a page reads part by part. */
export interface FileSource {
  size: number;
  /** Nothing means it can't be read any more. */
  read(offset: number, length: number): Buffer | null | Promise<Buffer | null>;
  close?(): void;
}

export function bytesSource(bytes: Buffer): FileSource {
  return {
    size: bytes.length,
    read: (offset, length) => bytes.subarray(offset, offset + length),
  };
}

/** Reads from an open file, so a large one never sits in memory. Closes it. */
export function openFileSource(fd: number, size: number): FileSource {
  // A closed file's number soon names another one, maybe another session's.
  let open = true;
  return {
    size,
    read: (offset, length) => {
      if (!open) throw new Error("The file is closed");
      const buffer = Buffer.alloc(length);
      return buffer.subarray(0, fs.readSync(fd, buffer, 0, length, offset));
    },
    close: () => {
      if (!open) return;
      open = false;
      fs.closeSync(fd);
    },
  };
}

interface Outgoing {
  user: string;
  stream: number;
  source: FileSource;
  offset: number;
  buffered: Buffer;
  /** When each blob that was not taken yet went out. */
  sent: number[];
  window: number;
  slowedAt: number;
  busy: boolean;
  closed: boolean;
}

/** The files and pictures on their way to someone's page. */
export class OutgoingFiles {
  private readonly files = new Map<number, Outgoing>();

  constructor(private readonly out: Output) {}

  /**
   * Sends the source on a stream that was announced already. With `wait` the
   * page says first that it is ready to read.
   */
  begin(
    user: string,
    stream: number,
    source: FileSource,
    { wait = false } = {},
  ): void {
    const file: Outgoing = {
      user,
      stream,
      source,
      offset: 0,
      buffered: Buffer.alloc(0),
      sent: [],
      window: FIRST_WINDOW,
      slowedAt: 0,
      busy: false,
      closed: false,
    };
    this.files.set(stream, file);
    if (!wait) void this.send(file);
  }

  /** Whether the acknowledgement was for a stream of these. */
  ack(user: string, stream: number, status: number): boolean {
    const file = this.files.get(stream);
    if (!file) return false;
    if (user !== file.user) return true;
    if (status !== Status.SUCCESS) {
      this.finish(file);
      return true;
    }
    this.pace(file);
    void this.send(file);
    return true;
  }

  /** Stops one, without telling the page. */
  drop(stream: number): void {
    const file = this.files.get(stream);
    if (file) this.finish(file);
  }

  leave(user: string): void {
    for (const file of [...this.files.values()]) {
      if (file.user === user) this.finish(file);
    }
  }

  close(): void {
    for (const file of [...this.files.values()]) this.finish(file);
  }

  /** Sends more at once on a fast connection, and less on a slow one. */
  private pace(file: Outgoing): void {
    const sent = file.sent.shift();
    if (sent === undefined) return;
    const now = Date.now();
    const took = now - sent;
    if (took < QUICK_MS) {
      file.window = Math.min(MAX_WINDOW, file.window + 1);
    } else if (took > SLOW_MS && sent > file.slowedAt) {
      // Once for everything that was on its way together.
      file.window = Math.max(MIN_WINDOW, file.window >> 1);
      file.slowedAt = now;
    }
  }

  private async send(file: Outgoing): Promise<void> {
    if (file.busy) return;
    file.busy = true;
    while (!file.closed && file.sent.length < file.window) {
      if (file.buffered.length === 0) {
        const reading = this.readNext(file);
        const next = reading instanceof Promise ? await reading : reading;
        if (file.closed) break;
        // A short file ends early, and the page sees the missing bytes.
        if (!next?.length) {
          this.out.to(file.user, encode("end", file.stream));
          this.finish(file);
          break;
        }
        file.buffered = next;
        file.offset += next.length;
      }
      this.sendBuffered(file);
    }
    file.busy = false;
  }

  private readNext(file: Outgoing): Buffer | null | Promise<Buffer | null> {
    const length = Math.min(READ_AHEAD, file.source.size - file.offset);
    if (length <= 0) return null;
    try {
      const next = file.source.read(file.offset, length);
      return next instanceof Promise
        ? next.then(
            (bytes) => bytes?.subarray(0, length) ?? null,
            () => null,
          )
        : (next?.subarray(0, length) ?? null);
    } catch {
      return null;
    }
  }

  private sendBuffered(file: Outgoing): void {
    const now = Date.now();
    let data = "";
    while (file.buffered.length > 0 && file.sent.length < file.window) {
      const blob = file.buffered.subarray(0, BLOB_SIZE);
      file.buffered = file.buffered.subarray(blob.length);
      file.sent.push(now);
      data += encode("blob", file.stream, blob.toString("base64"));
    }
    this.out.to(file.user, data);
  }

  private finish(file: Outgoing): void {
    if (file.closed) return;
    file.closed = true;
    file.buffered = Buffer.alloc(0);
    this.files.delete(file.stream);
    this.out.closeStream(file.stream);
    try {
      file.source.close?.();
    } catch {
      // Already closed.
    }
  }
}
