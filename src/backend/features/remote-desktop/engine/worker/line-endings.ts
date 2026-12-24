/** Guacamole's normalize-clipboard: preserve, unix or windows line endings. */
export function normalizeLineEndings(text: string, mode: string): string {
  if (mode === "unix") return text.replace(/\r\n?/g, "\n");
  if (mode === "windows") return text.replace(/\r\n?|\n/g, "\r\n");
  return text;
}
