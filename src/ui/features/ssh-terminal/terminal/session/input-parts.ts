/**
 * The server drops a message over 1 MB, and one character can take six bytes
 * in JSON.
 */
const MAX_INPUT_CHARS = 128 * 1024;

/** A big paste in parts the server takes, never cutting a character in two. */
export function inputParts(data: string): string[] {
  if (data.length <= MAX_INPUT_CHARS) return [data];
  const parts: string[] = [];
  let start = 0;
  while (start < data.length) {
    let end = Math.min(start + MAX_INPUT_CHARS, data.length);
    const last = data.charCodeAt(end - 1);
    if (end < data.length && last >= 0xd800 && last <= 0xdbff) end--;
    parts.push(data.slice(start, end));
    start = end;
  }
  return parts;
}
