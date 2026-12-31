import { Writable } from "node:stream";

/**
 * A sink that keeps the first length bytes and then fails, which stops a
 * download that was only wanted for a part of a file.
 */
export function collectFirst(length: number) {
  const chunks: Buffer[] = [];
  let total = 0;
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      const part = chunk.subarray(0, length - total);
      chunks.push(Buffer.from(part));
      total += part.length;
      done(total < length ? null : new Error("Read enough"));
    },
  });
  return {
    sink,
    full: () => total >= length,
    bytes: () => Buffer.concat(chunks, total),
  };
}
