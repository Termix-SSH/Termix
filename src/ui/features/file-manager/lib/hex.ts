/** Small pieces of the hex view that need no screen. */

/** A byte count from "1024" or "0x400", or null. */
export function parseOffset(text: string): number | null {
  const value = text.trim().replace(/[_,\s]/g, "");
  if (!/^(0x[0-9a-f]+|\d+)$/i.test(value)) return null;
  const offset = Number(value);
  return Number.isSafeInteger(offset) ? offset : null;
}

/** The bytes of "de ad be ef" or "DEADBEEF", or null. */
export function parseHexBytes(text: string): Uint8Array | null {
  const value = text.replace(/0x/gi, "").replace(/[\s,:-]/g, "");
  if (!value || value.length % 2 || /[^0-9a-f]/i.test(value)) return null;
  return Uint8Array.from(value.match(/../g)!, (pair) => parseInt(pair, 16));
}

export function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

export function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

/** Whether the start of a file is something a text editor would ruin. */
export function looksBinary(head: Uint8Array): boolean {
  if (!head.length) return false;
  // UTF-16 text is half zeros.
  const [first, second] = head;
  if (
    (first === 0xff && second === 0xfe) ||
    (first === 0xfe && second === 0xff)
  )
    return false;
  let odd = 0;
  for (const byte of head) {
    if (byte === 0) return true;
    // Control characters other than tabs, new lines and escape.
    if (byte < 32 && (byte < 9 || byte > 13) && byte !== 27) odd += 1;
  }
  return odd / head.length > 0.1;
}

export function hexByte(byte: number): string {
  return byte.toString(16).padStart(2, "0");
}

/** The text column: printable ASCII, a dot for the rest. */
export function asciiChar(byte: number): string {
  return byte >= 32 && byte < 127 ? String.fromCharCode(byte) : ".";
}

export function offsetText(offset: number, size: number): string {
  return offset
    .toString(16)
    .padStart(Math.max(8, Math.max(0, size - 1).toString(16).length), "0");
}

/** The tallest the scroll area gets; browsers cap elements near 16M px. */
export const MAX_SCROLL_HEIGHT = 8_000_000;

/** The first row shown for a scroll position, also when rows are squeezed. */
export function rowAtScroll(
  scrollTop: number,
  maxScroll: number,
  maxTopRow: number,
): number {
  if (maxScroll <= 0 || maxTopRow <= 0) return 0;
  return Math.round((Math.min(scrollTop, maxScroll) / maxScroll) * maxTopRow);
}
