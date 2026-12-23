import type { TaskHandle } from "./tasks.js";

/** The most one read for the hex view returns. */
export const MAX_RANGE = 256 * 1024;
const MAX_NEEDLE = 256;
const PROGRESS_EVERY = 16 * 1024 * 1024;

/** A file read in parts. */
export interface ByteSource {
  size: number;
  read(start: number, length: number): Promise<Buffer>;
  /** Everything from start, when there is a faster way than read. */
  stream?(start: number): AsyncIterable<Buffer>;
}

function whole(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (!/^\d{1,16}$/.test(String(value))) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

export function rangeParams(query: {
  offset?: unknown;
  length?: unknown;
}): { offset: number; length: number } | null {
  const offset = whole(query.offset);
  const length = whole(query.length);
  if (offset === null || length === null || length < 1) return null;
  return { offset, length: Math.min(length, MAX_RANGE) };
}

export function findParams(body: {
  from?: unknown;
  bytes?: unknown;
}): { from: number; needle: Buffer } | null {
  const from = whole(body?.from);
  if (from === null || typeof body.bytes !== "string") return null;
  const needle = Buffer.from(body.bytes, "base64");
  if (!needle.length || needle.length > MAX_NEEDLE) return null;
  return { from, needle };
}

/** The answer of readRange. */
export async function readRange(
  source: ByteSource,
  offset: number,
  length: number,
) {
  const want = Math.max(0, Math.min(length, source.size - offset));
  const data = want ? await source.read(offset, want) : Buffer.alloc(0);
  return { size: source.size, offset, data: data.toString("base64") };
}

async function* parts(source: ByteSource, from: number, step: number) {
  for (let at = from; at < source.size;) {
    const part = await source.read(at, Math.min(step, source.size - at));
    if (!part.length) return;
    at += part.length;
    yield part;
  }
}

/**
 * Looks for the first place the bytes appear at or after from, and says how
 * far it has read on the way.
 */
export async function findBytes(
  task: TaskHandle,
  source: ByteSource,
  needle: Buffer,
  from: number,
  step = 1024 * 1024,
): Promise<void> {
  if (from >= source.size) return;
  const chunks = source.stream?.(from) ?? parts(source, from, step);
  // The end of the last part, where a match may start.
  let tail = Buffer.alloc(0);
  let tailAt = from;
  let reported = from;
  for await (const chunk of chunks) {
    if (task.signal.aborted) return;
    const data = tail.length ? Buffer.concat([tail, chunk]) : chunk;
    const found = data.indexOf(needle);
    if (found !== -1) {
      task.emit({ type: "match", offset: tailAt + found });
      return;
    }
    const keep = Math.min(data.length, needle.length - 1);
    tail = Buffer.from(data.subarray(data.length - keep));
    tailAt += data.length - keep;
    if (tailAt - reported >= PROGRESS_EVERY) {
      reported = tailAt;
      task.emit({ type: "progress", at: tailAt });
    }
  }
}
