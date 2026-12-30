import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openFileSource, type FileSource } from "../outgoing.js";

/** Jobs that wait for their end together take no more than this. */
export const MAX_PRINT_BYTES = 512 * 1024 * 1024;

/** A new file only the caller can reach: its name is gone at once. */
export function openScratchFile(): number {
  const file = path.join(
    os.tmpdir(),
    `termix-print-${crypto.randomBytes(12).toString("hex")}`,
  );
  const fd = fs.openSync(file, "wx+", 0o600);
  try {
    fs.unlinkSync(file);
  } catch {
    // The system clears its own temporary folder.
  }
  return fd;
}

/** First 4 bytes of a print job say what it is. */
export function printFile(bytes: Uint8Array): {
  name: string;
  mimetype: string;
} {
  const head = Buffer.from(bytes.subarray(0, 4)).toString("latin1");
  const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
  if (head === "%PDF")
    return { name: `print-${stamp}.pdf`, mimetype: "application/pdf" };
  if (head.startsWith("%!")) {
    return { name: `print-${stamp}.ps`, mimetype: "application/postscript" };
  }
  return { name: `print-${stamp}.xps`, mimetype: "application/oxps" };
}

/**
 * Print jobs on their way from the server. They wait on disk, since one can
 * be larger than the memory a session gets.
 */
export class PrintSpool {
  private readonly jobs = new Map<number, { fd: number; size: number }>();

  constructor(
    private readonly send: (
      name: string,
      mimetype: string,
      source: FileSource,
    ) => void,
    private readonly dropped: (reason: string) => void,
    private readonly limit = MAX_PRINT_BYTES,
  ) {}

  /** The functions handed to the WASM client, by the names it calls. */
  host(): Record<string, (...args: never[]) => unknown> {
    return {
      print_write: (id: number, data: Uint8Array) => this.write(id, data),
      print_close: (id: number, whole: boolean) => this.close(id, whole),
    };
  }

  /** False when the job can't go on. It is gone then. */
  write(id: number, data: Uint8Array): boolean {
    let job = this.jobs.get(id);
    try {
      if (!job) {
        job = { fd: openScratchFile(), size: 0 };
        this.jobs.set(id, job);
      }
      let waiting = data.length;
      for (const { size } of this.jobs.values()) waiting += size;
      if (waiting > this.limit) {
        this.dropped("too large");
        this.close(id, false);
        return false;
      }
      let at = 0;
      while (at < data.length) {
        at += fs.writeSync(job.fd, data, at, data.length - at, job.size + at);
      }
      job.size += data.length;
      return true;
    } catch (error) {
      this.dropped((error as Error).message);
      this.close(id, false);
      return false;
    }
  }

  close(id: number, whole: boolean): void {
    const job = this.jobs.get(id);
    if (!job) return;
    this.jobs.delete(id);
    if (!whole || job.size === 0) {
      fs.closeSync(job.fd);
      return;
    }
    const head = Buffer.alloc(4);
    fs.readSync(job.fd, head, 0, 4, 0);
    const { name, mimetype } = printFile(head);
    this.send(name, mimetype, openFileSource(job.fd, job.size));
  }

  reset(): void {
    for (const id of [...this.jobs.keys()]) this.close(id, false);
  }
}
