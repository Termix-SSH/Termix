/**
 * The Guacamole wire format: `LENGTH.VALUE,LENGTH.VALUE;` where each length
 * counts Unicode code points, not UTF-16 units.
 */

const SURROGATE = /[\uD800-\uDBFF]/;

/** Code point length, cheap for the ASCII base64 that makes up most traffic. */
export function codePointLength(value: string): number {
  if (!SURROGATE.test(value)) return value.length;
  let length = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) i++;
    length++;
  }
  return length;
}

export type Arg = string | number | boolean;

export function encode(opcode: string, ...args: Arg[]): string {
  let out = `${codePointLength(opcode)}.${opcode}`;
  for (const arg of args) {
    const value = String(arg);
    out += `,${codePointLength(value)}.${value}`;
  }
  return `${out};`;
}

export interface Instruction {
  opcode: string;
  args: string[];
}

/**
 * The largest message a browser may send on the display socket. Uploads and
 * clipboard text arrive in small blobs, so this only stops abuse.
 */
export const DISPLAY_MAX_PAYLOAD = 4 * 1024 * 1024;

/** Digits a length may have, far past any limit below. */
const MAX_DIGITS = 9;

/** Where `points` code points from `start` end, or how many are missing. */
function skip(
  text: string,
  start: number,
  points: number,
): { end: number; left: number } {
  const whole = text.slice(start, start + points);
  if (!SURROGATE.test(whole)) {
    return { end: start + whole.length, left: points - whole.length };
  }
  let end = start;
  let left = points;
  while (left > 0 && end < text.length) {
    const code = text.charCodeAt(end);
    end += code >= 0xd800 && code <= 0xdbff ? 2 : 1;
    left--;
  }
  return { end: Math.min(end, text.length), left };
}

/**
 * Streaming parser for what clients send. A WebSocket message may hold
 * several instructions or end halfway through one. Text is read once, however
 * small the pieces are.
 */
export class Parser {
  private elements: string[] = [];
  private digits = "";
  private value = "";
  /** Code points the current value still needs, null while reading a length. */
  private left: number | null = null;
  private held = 0;
  /** Half of a character the last message was cut in. */
  private half = "";

  /** Most characters one instruction may take before the peer is cut off. */
  constructor(private readonly limit = DISPLAY_MAX_PAYLOAD) {}

  receive(data: string): Instruction[] {
    let text = this.half + data;
    this.half = "";
    const last = text.charCodeAt(text.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) {
      this.half = text.slice(-1);
      text = text.slice(0, -1);
    }
    const out: Instruction[] = [];
    let pos = 0;
    while (pos < text.length) {
      const from = pos;
      const finished = out.length;
      pos =
        this.left === null
          ? this.readLength(text, pos)
          : this.readValue(text, pos, this.left, out);
      this.held = out.length > finished ? 0 : this.held + pos - from;
      if (this.held > this.limit) {
        throw new Error("Guacamole instruction too large");
      }
    }
    return out;
  }

  private readLength(text: string, pos: number): number {
    const dot = text.indexOf(".", pos);
    const end = dot === -1 ? text.length : dot;
    if (this.digits.length + end - pos > MAX_DIGITS) {
      throw new Error("Malformed Guacamole instruction");
    }
    this.digits += text.slice(pos, end);
    if (!/^\d+$/.test(this.digits)) {
      throw new Error("Malformed Guacamole instruction");
    }
    if (dot === -1) return end;
    this.left = Number(this.digits);
    this.digits = "";
    if (this.left > this.limit) {
      throw new Error("Guacamole instruction too large");
    }
    return dot + 1;
  }

  /** The rest of a value, then the `,` or `;` behind it. */
  private readValue(
    text: string,
    pos: number,
    points: number,
    out: Instruction[],
  ): number {
    const { end, left } = skip(text, pos, points);
    this.value += text.slice(pos, end);
    this.left = left;
    if (left > 0 || end >= text.length) return end;
    const terminator = text[end];
    if (terminator !== "," && terminator !== ";") {
      throw new Error("Malformed Guacamole instruction");
    }
    this.elements.push(this.value);
    this.value = "";
    this.left = null;
    if (terminator === ";") {
      const [opcode = "", ...args] = this.elements;
      this.elements = [];
      out.push({ opcode, args });
    }
    return end + 1;
  }
}

/** Guacamole status codes, as Guacamole sends them in `error`. */
export const Status = {
  SUCCESS: 0x0000,
  UNSUPPORTED: 0x0100,
  SERVER_ERROR: 0x0200,
  SERVER_BUSY: 0x0201,
  UPSTREAM_TIMEOUT: 0x0202,
  UPSTREAM_ERROR: 0x0203,
  RESOURCE_NOT_FOUND: 0x0204,
  RESOURCE_CONFLICT: 0x0205,
  RESOURCE_CLOSED: 0x0206,
  UPSTREAM_NOT_FOUND: 0x0207,
  UPSTREAM_UNAVAILABLE: 0x0208,
  SESSION_CONFLICT: 0x0209,
  SESSION_TIMEOUT: 0x020a,
  SESSION_CLOSED: 0x020b,
  CLIENT_BAD_REQUEST: 0x0300,
  CLIENT_UNAUTHORIZED: 0x0301,
  CLIENT_FORBIDDEN: 0x0303,
  CLIENT_TIMEOUT: 0x0308,
  CLIENT_OVERRUN: 0x030d,
  CLIENT_BAD_TYPE: 0x030f,
  CLIENT_TOO_MANY: 0x031d,
} as const;
