/**
 * What is inside the encryption and gzip: a list of entries, each a small JSON
 * head and then its bytes in length prefixed frames. An empty frame ends an
 * entry, so nothing has to know a size before it is written.
 *
 * Every length read from a file is checked against a cap before any memory is
 * set aside for it.
 */

import crypto from "node:crypto";
import { damaged } from "./problem.js";

const HEAD_MARK = 0x45;
const END_MARK = 0x5a;
export const MAX_HEAD_BYTES = 256 * 1024;
export const MAX_FRAME_BYTES = 1024 * 1024;

export interface EntryHead {
  type: string;
  [key: string]: unknown;
}

function uint32(value: number): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value, 0);
  return out;
}

export interface WrittenEntry {
  bytes: number;
  sha256: string;
}

/** One entry as bytes. Returns its size and hash for the manifest. */
export async function* writeEntry(
  head: EntryHead,
  body: AsyncIterable<Buffer> | Iterable<Buffer>,
): AsyncGenerator<Buffer, WrittenEntry> {
  const json = Buffer.from(JSON.stringify(head), "utf8");
  if (json.length > MAX_HEAD_BYTES)
    throw new Error("The entry head is too big");
  yield Buffer.concat([Buffer.from([HEAD_MARK]), uint32(json.length), json]);
  const hash = crypto.createHash("sha256");
  let bytes = 0;
  for await (const chunk of body) {
    for (let at = 0; at < chunk.length; at += MAX_FRAME_BYTES) {
      const part = chunk.subarray(at, at + MAX_FRAME_BYTES);
      hash.update(part);
      bytes += part.length;
      yield uint32(part.length);
      yield part;
    }
  }
  yield uint32(0);
  return { bytes, sha256: hash.digest("hex") };
}

export const endOfEntries = () => Buffer.from([END_MARK]);

/** Reads exact amounts out of a stream of chunks. */
class ByteReader {
  private parts: Buffer[] = [];
  private size = 0;
  private readonly source: AsyncIterator<Buffer>;

  constructor(
    source: AsyncIterable<Buffer>,
    private readonly maxTotal: number,
  ) {
    this.source = source[Symbol.asyncIterator]();
  }

  total = 0;

  async read(length: number): Promise<Buffer> {
    while (this.size < length) {
      const next = await this.source.next();
      if (next.done) throw damaged();
      this.parts.push(next.value);
      this.size += next.value.length;
      this.total += next.value.length;
      if (this.total > this.maxTotal)
        throw damaged("The backup holds too much");
    }
    const first = this.parts[0];
    if (first && first.length >= length) {
      this.parts[0] = first.subarray(length);
      this.size -= length;
      return first.subarray(0, length);
    }
    const all = Buffer.concat(this.parts);
    this.parts = [all.subarray(length)];
    this.size = all.length - length;
    return all.subarray(0, length);
  }

  async isEmpty(): Promise<boolean> {
    if (this.size > 0) return false;
    return (await this.source.next()).done === true;
  }

  async close(): Promise<void> {
    await this.source.return?.();
  }
}

export interface ReadEntry {
  head: EntryHead;
  /** Has to be read to its end before the next entry. */
  body: AsyncGenerator<Buffer>;
  /** Filled once the body was read. */
  result: WrittenEntry | null;
}

/** Walks the entries. Anything the caller did not read is skipped over. */
export async function* readEntries(
  source: AsyncIterable<Buffer>,
  limits: { maxTotal?: number } = {},
): AsyncGenerator<ReadEntry> {
  const reader = new ByteReader(source, limits.maxTotal ?? Infinity);
  try {
    for (;;) {
      const mark = (await reader.read(1))[0];
      if (mark === END_MARK) {
        if (!(await reader.isEmpty())) throw damaged();
        return;
      }
      if (mark !== HEAD_MARK) throw damaged();
      const headLength = (await reader.read(4)).readUInt32BE(0);
      if (headLength > MAX_HEAD_BYTES) throw damaged();
      let head: EntryHead;
      try {
        head = JSON.parse((await reader.read(headLength)).toString("utf8"));
      } catch (error) {
        if (error instanceof SyntaxError) throw damaged();
        throw error;
      }
      if (!head || typeof head !== "object" || typeof head.type !== "string") {
        throw damaged();
      }
      const entry: ReadEntry = { head, result: null, body: undefined as never };
      const hash = crypto.createHash("sha256");
      let bytes = 0;
      entry.body = (async function* () {
        for (;;) {
          const length = (await reader.read(4)).readUInt32BE(0);
          if (length === 0) break;
          if (length > MAX_FRAME_BYTES) throw damaged();
          const part = await reader.read(length);
          hash.update(part);
          bytes += length;
          yield part;
        }
        entry.result = { bytes, sha256: hash.digest("hex") };
      })();
      yield entry;
      for await (const rest of entry.body) void rest;
      if (!entry.result) throw damaged();
    }
  } finally {
    await reader.close();
  }
}
