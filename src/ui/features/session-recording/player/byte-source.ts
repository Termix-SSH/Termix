const CHUNK = 1024 * 1024;
const KEPT = 24;

/** The bytes of a recording, read in parts so none is held whole. */
export interface ByteSource {
  readonly size: number;
  read(start: number, end: number): Promise<Uint8Array>;
}

/**
 * Reads whole chunks, keeps the newest ones and gets the next one early, so
 * playing on and small jumps don't wait for the network.
 */
export function chunkedSource(
  size: number,
  fetchBytes: (start: number, end: number) => Promise<Uint8Array>,
): ByteSource {
  const chunks = new Map<number, Promise<Uint8Array>>();

  const chunk = (index: number): Promise<Uint8Array> => {
    let bytes = chunks.get(index);
    if (bytes) {
      chunks.delete(index);
    } else {
      bytes = fetchBytes(index * CHUNK, Math.min((index + 1) * CHUNK, size));
      bytes.catch(() => chunks.delete(index));
    }
    chunks.set(index, bytes);
    if (chunks.size > KEPT) chunks.delete(chunks.keys().next().value!);
    return bytes;
  };

  return {
    size,
    async read(start, end) {
      const last = Math.min(end, size);
      if (start >= last) return new Uint8Array(0);
      const parts: Uint8Array[] = [];
      for (let at = start; at < last;) {
        const index = Math.floor(at / CHUNK);
        const from = index * CHUNK;
        parts.push((await chunk(index)).subarray(at - from, last - from));
        at = from + CHUNK;
        if (at < size) void chunk(index + 1).catch(() => {});
      }
      return joinBytes(parts);
    },
  };
}

export function joinBytes(parts: Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0),
  );
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The end of the chunk a byte is in, so reads line up with the chunks. */
export const chunkEnd = (at: number) => (Math.floor(at / CHUNK) + 1) * CHUNK;
