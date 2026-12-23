/**
 * ZMODEM frames: headers and data packets as bytes, both ways.
 *
 * Based on zmodem.js, Copyright 2017 Gasper Software Consulting, licensed
 * under the Apache License, Version 2.0. You may obtain a copy at
 * http://www.apache.org/licenses/LICENSE-2.0. It is distributed on an "AS IS"
 * basis, without warranties or conditions of any kind.
 *
 * Changed by Termix: rewritten in TypeScript with only the parts we use, a
 * parser that reads one byte at a time, and a limit on every size.
 */

const ZPAD = 0x2a;
/** Escapes the next byte. Five in a row cancel the transfer. */
const ZDLE = 0x18;
const XON = 0x11;
const XOFF = 0x13;
const CR = 0x0d;
const LF = 0x0a;
const BACKSPACE = 0x08;
const HIGH_BIT = 0x80;

export const ZFrame = {
  RQINIT: 0,
  RINIT: 1,
  SINIT: 2,
  ACK: 3,
  FILE: 4,
  SKIP: 5,
  ABORT: 7,
  FIN: 8,
  RPOS: 9,
  DATA: 10,
  EOF: 11,
  FERR: 12,
} as const;

/** How a data packet ends. */
export const ZEnd = {
  /** The frame is over, a header follows. */
  LAST: 0x68,
  /** More packets follow. */
  MORE: 0x69,
  /** More packets follow, and the sender wants an answer. */
  MORE_ACK: 0x6a,
  /** The frame is over, and the sender wants an answer. */
  LAST_ACK: 0x6b,
} as const;

/** lrzsz sends up to 8 KB, a few other programs up to 32 KB. */
export const MAX_PACKET = 32 * 1024;

const CANCEL_COUNT = 5;

/**
 * Tells the other side to give up, then wipes the junk from its prompt. Twice
 * as many as needed, like lrzsz: a busy sz swallows the first one.
 */
export const CANCEL = Uint8Array.of(
  ...Array<number>(CANCEL_COUNT * 2).fill(ZDLE),
  ...Array<number>(CANCEL_COUNT * 2).fill(BACKSPACE),
);

export interface ZHeader {
  type: number;
  /** The four bytes after the type: flags or a file position. */
  value: Uint8Array;
}

export class ZmodemError extends Error {}

/** The other side ended the transfer. `rest` is what it printed after. */
export class ZmodemCancelled extends ZmodemError {
  constructor(readonly rest: Uint8Array) {
    super("The host cancelled the transfer");
  }
}

export function packPosition(position: number): Uint8Array {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, position, true);
  return bytes;
}

export function readPosition(header: ZHeader): number {
  const { buffer, byteOffset } = header.value;
  return new DataView(buffer, byteOffset, 4).getUint32(0, true);
}

function crc16(bytes: Uint8Array): Uint8Array {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1;
    }
    crc &= 0xffff;
  }
  return Uint8Array.of(crc >> 8, crc & 0xff);
}

const CRC32_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) {
    crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return crc;
});

function crc32(bytes: Uint8Array): Uint8Array {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return packPosition(~crc >>> 0);
}

function join(...parts: ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const text = (value: string) => new TextEncoder().encode(value);

/** Every control byte is escaped, so nothing on the way acts on one. */
function escape(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length * 2);
  let at = 0;
  for (const byte of bytes) {
    if (byte & 0x60) {
      out[at++] = byte;
    } else {
      out[at++] = ZDLE;
      out[at++] = byte ^ 0x40;
    }
  }
  return out.subarray(0, at);
}

export function hexHeader(
  type: number,
  value: Uint8Array = new Uint8Array(4),
): Uint8Array {
  const body = join([type], value);
  const hex = Array.from(join(body, crc16(body)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const noXon = type === ZFrame.ACK || type === ZFrame.FIN;
  return join(
    [ZPAD, ZPAD, ZDLE],
    text(`B${hex}`),
    [CR, LF | HIGH_BIT],
    noXon ? [] : [XON],
  );
}

export function binaryHeader(
  type: number,
  value: Uint8Array = new Uint8Array(4),
): Uint8Array {
  const body = join([type], value);
  return join([ZPAD, ZDLE], text("A"), escape(join(body, crc16(body))));
}

export function dataPacket(payload: Uint8Array, end: number): Uint8Array {
  return join(
    escape(payload),
    [ZDLE, end],
    escape(crc16(join(payload, [end]))),
  );
}

export interface FrameHandler {
  header: (header: ZHeader) => void;
  packet: (payload: Uint8Array, end: number) => void;
  /** Bytes between frames, such as an error printed by the host. */
  text: (bytes: Uint8Array) => void;
}

const FRAMES_WITH_DATA: number[] = [ZFrame.SINIT, ZFrame.FILE, ZFrame.DATA];

const HEX_LENGTH = 14;
const NEED_MORE = -1;
/** Added to a frame end so it can't be mistaken for a byte of the file. */
const END = 0x100;

const isHexDigit = (byte: number) =>
  (byte >= 0x30 && byte <= 0x39) || (byte >= 0x61 && byte <= 0x66);

type Step =
  "text" | "pad" | "kind" | "hex" | "binary" | "cr" | "lf" | "data" | "check";

/** Reads frames from bytes that arrive in pieces of any size. */
export class FrameReader {
  private step: Step = "text";
  private readonly buffer = new Uint8Array(MAX_PACKET);
  private length = 0;
  private check: number[] = [];
  private end = 0;
  private escaped = false;
  private cancels = 0;
  private wide = false;
  private hasData = false;
  private stray: number[] = [];
  private stopped = false;

  constructor(private readonly on: FrameHandler) {}

  /** Leaves the rest of the bytes unread. */
  stop(): void {
    this.stopped = true;
  }

  /** Returns how many bytes were read. All of them, unless it was stopped. */
  read(bytes: Uint8Array): number {
    let at = 0;
    while (at < bytes.length && !this.stopped) {
      const byte = bytes[at++];
      this.cancels = byte === ZDLE ? this.cancels + 1 : 0;
      if (this.cancels === CANCEL_COUNT) {
        while (bytes[at] === ZDLE || bytes[at] === BACKSPACE) at++;
        throw new ZmodemCancelled(bytes.slice(at));
      }
      const plain = byte & ~HIGH_BIT;
      // Flow control bytes can turn up anywhere and mean nothing.
      if (plain !== XON && plain !== XOFF) this.take(byte);
    }
    this.flushText();
    return at;
  }

  private take(byte: number): void {
    switch (this.step) {
      case "cr":
        this.step = "lf";
        if ((byte & ~HIGH_BIT) === CR) return;
        return this.take(byte);
      case "lf":
        this.step = this.hasData ? "data" : "text";
        if ((byte & ~HIGH_BIT) === LF) return;
        return this.take(byte);
      case "text":
        if (byte === ZPAD) this.step = "pad";
        else this.stray.push(byte);
        return;
      case "pad":
        if (byte === ZPAD) return;
        if (byte === ZDLE) this.step = "kind";
        else this.notAHeader(byte);
        return;
      case "kind":
        this.length = 0;
        this.escaped = false;
        this.wide = byte === 0x43;
        if (byte === 0x42) this.step = "hex";
        else if (byte === 0x41 || this.wide) this.step = "binary";
        else this.notAHeader(byte);
        return;
      case "hex":
        return this.takeHex(byte);
      case "binary":
        return this.takeBinary(byte);
      case "data":
        return this.takeData(byte);
      case "check":
        return this.takeCheck(byte);
    }
  }

  private notAHeader(byte: number): void {
    this.step = "text";
    this.stray.push(ZPAD, byte);
  }

  private flushText(): void {
    if (this.stray.length === 0) return;
    const bytes = Uint8Array.from(this.stray);
    this.stray = [];
    this.on.text(bytes);
  }

  private takeHex(byte: number): void {
    if (!isHexDigit(byte)) throw new ZmodemError("Bad ZMODEM header");
    this.buffer[this.length++] = byte;
    if (this.length < HEX_LENGTH) return;
    const digits = String.fromCharCode(...this.buffer.subarray(0, HEX_LENGTH));
    this.finishHeader(
      Uint8Array.from(digits.match(/../g)!, (pair) => parseInt(pair, 16)),
      "cr",
    );
  }

  private takeBinary(byte: number): void {
    const value = this.unescape(byte);
    if (value === NEED_MORE) return;
    if (value >= END) throw new ZmodemError("Bad ZMODEM header");
    this.buffer[this.length++] = value;
    if (this.length < (this.wide ? 9 : 7)) return;
    this.finishHeader(
      this.buffer.slice(0, this.length),
      FRAMES_WITH_DATA.includes(this.buffer[0]) ? "data" : "text",
    );
  }

  private finishHeader(bytes: Uint8Array, next: Step): void {
    this.verify(bytes.subarray(0, 5), bytes.subarray(5));
    this.hasData = FRAMES_WITH_DATA.includes(bytes[0]);
    this.length = 0;
    this.escaped = false;
    this.step = next;
    this.flushText();
    this.on.header({ type: bytes[0], value: bytes.slice(1, 5) });
  }

  private takeData(byte: number): void {
    const value = this.unescape(byte);
    if (value === NEED_MORE) return;
    if (value >= END) {
      this.end = value - END;
      this.check = [];
      this.step = "check";
      return;
    }
    if (this.length === MAX_PACKET) {
      throw new ZmodemError("ZMODEM packet is too big");
    }
    this.buffer[this.length++] = value;
  }

  private takeCheck(byte: number): void {
    const value = this.unescape(byte);
    if (value === NEED_MORE) return;
    if (value >= END) throw new ZmodemError("Bad ZMODEM packet");
    this.check.push(value);
    if (this.check.length < (this.wide ? 4 : 2)) return;
    const payload = this.buffer.slice(0, this.length);
    this.verify(join(payload, [this.end]), Uint8Array.from(this.check));
    this.length = 0;
    const over = this.end === ZEnd.LAST || this.end === ZEnd.LAST_ACK;
    this.step = over ? "text" : "data";
    this.on.packet(payload, this.end);
  }

  private verify(bytes: Uint8Array, expected: Uint8Array): void {
    const sum = this.wide ? crc32(bytes) : crc16(bytes);
    if (sum.some((byte, index) => byte !== expected[index])) {
      throw new ZmodemError("ZMODEM checksum does not match");
    }
  }

  private unescape(byte: number): number {
    if (!this.escaped) {
      if (byte !== ZDLE) return byte;
      this.escaped = true;
      return NEED_MORE;
    }
    // More ZDLEs are the start of a cancel.
    if (byte === ZDLE) return NEED_MORE;
    this.escaped = false;
    if (byte >= ZEnd.LAST && byte <= ZEnd.LAST_ACK) return END + byte;
    if (byte === 0x6c) return 0x7f;
    if (byte === 0x6d) return 0xff;
    if ((byte & 0x60) === 0x40) return byte ^ 0x40;
    throw new ZmodemError("Bad ZMODEM escape");
  }
}

const HEX_START = [ZPAD, ZPAD, ZDLE, 0x42];

export type Detected =
  | { kind: "text" }
  /** The start of a header, the rest is still on the way. */
  | { kind: "partial" }
  | { kind: "start"; header: ZHeader; before: Uint8Array };

/**
 * Tells a transfer from output that only looks like one. A real one stops
 * right after its first header and waits for an answer.
 */
export function detectStart(bytes: Uint8Array): Detected {
  const at = bytes.findIndex((_, index) =>
    HEX_START.every((byte, offset) => bytes[index + offset] === byte),
  );
  if (at < 0) return { kind: "text" };
  const first = at + HEX_START.length;
  const digits = bytes.subarray(first, first + HEX_LENGTH);
  if (!digits.every(isHexDigit)) return { kind: "text" };
  const tail = Array.from(bytes.subarray(first + HEX_LENGTH));
  const whole = String.fromCharCode(...tail.map((byte) => byte & ~HIGH_BIT));
  if (digits.length < HEX_LENGTH || whole === "" || whole === "\r") {
    return { kind: "partial" };
  }
  if (!/^\r?\n\x11?$/.test(whole)) return { kind: "text" };

  let header: ZHeader | undefined;
  const reader = new FrameReader({
    header: (found) => (header = found),
    packet: () => undefined,
    text: () => undefined,
  });
  try {
    reader.read(bytes.subarray(at));
  } catch {
    return { kind: "text" };
  }
  if (header?.type !== ZFrame.RQINIT && header?.type !== ZFrame.RINIT) {
    return { kind: "text" };
  }
  return { kind: "start", header, before: bytes.slice(0, at) };
}
