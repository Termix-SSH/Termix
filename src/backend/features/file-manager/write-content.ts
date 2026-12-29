/**
 * The editor sends text. Binary callers say so with encoding "base64";
 * guessing breaks text that happens to be valid base64.
 */
export function decodeWriteContent(
  content: unknown,
  encoding?: unknown,
): Buffer {
  if (Buffer.isBuffer(content)) return content;
  if (typeof content === "string") {
    return Buffer.from(content, encoding === "base64" ? "base64" : "utf8");
  }
  return Buffer.from(content as ArrayLike<number>);
}
