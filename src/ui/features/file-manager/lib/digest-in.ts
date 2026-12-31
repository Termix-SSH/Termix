/** `ABC...  name` and `SHA256 (name) = abc...` both give the digest. */

export function digestIn(text: string): string {
  const found = text.match(/\b([0-9a-f]{64}|[0-9a-f]{40}|[0-9a-f]{32})\b/i);
  return found ? found[1].toLowerCase() : text.trim().toLowerCase();
}
