/** Starts a full picture of the screen, so a player can begin right there. */
export const KEYFRAME_OPCODE = "termix-keyframe";

export interface RecordedInstruction {
  opcode: string;
  args: string[];
  /** Byte offsets in the recording: the first byte, and one past the last. */
  start: number;
  end: number;
}

const DOT = 0x2e;
const COMMA = 0x2c;
const SEMICOLON = 0x3b;
const ZERO = 0x30;
/** No element is this long, so a longer number is damage. */
const MAX_DIGITS = 8;
const text = new TextDecoder();

/**
 * Reads the whole instructions at the start of the bytes. Lengths in the file
 * count characters and offsets count bytes, so both are followed here.
 * `rest` is how many bytes of a cut off last instruction are left over.
 * Nothing can be read after damage.
 */
export function readInstructions(
  bytes: Uint8Array,
  at = 0,
): { instructions: RecordedInstruction[]; rest: number; damaged: boolean } {
  const instructions: RecordedInstruction[] = [];
  const damaged = () => ({ instructions, rest: 0, damaged: true });
  let start = 0;
  let position = 0;
  let elements: string[] = [];
  while (position < bytes.length) {
    let length = 0;
    let digits = 0;
    while (position < bytes.length && bytes[position] !== DOT) {
      const digit = bytes[position++] - ZERO;
      if (digit < 0 || digit > 9 || ++digits > MAX_DIGITS) return damaged();
      length = length * 10 + digit;
    }
    if (position >= bytes.length) break;
    position++;

    let end = position;
    if (elements[0] === "blob" && elements.length === 2) {
      // Base64, where a character is always one byte.
      end += length;
    } else {
      for (let left = length; left > 0 && end < bytes.length; left--) {
        end++;
        while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end++;
      }
    }
    if (end >= bytes.length) break;
    elements.push(text.decode(bytes.subarray(position, end)));
    position = end + 1;
    if (bytes[end] === SEMICOLON) {
      const [opcode, ...args] = elements;
      instructions.push({
        opcode,
        args,
        start: at + start,
        end: at + position,
      });
      elements = [];
      start = position;
    } else if (bytes[end] !== COMMA) {
      return damaged();
    }
  }
  return { instructions, rest: bytes.length - start, damaged: false };
}
