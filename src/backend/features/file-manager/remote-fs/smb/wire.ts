import { RemoteStopError } from "../limits.js";

/** SMB 2 and 3 on the wire, from MS-SMB2. Numbers are little endian. */

export const HEADER = 64;
export const CREDIT_BYTES = 65536;
/** The largest read or write we ask for. */
export const MAX_IO = 1024 * 1024;
/** No answer is longer than one read plus its headers. */
export const MAX_FRAME = MAX_IO + 4096;

export const Command = {
  negotiate: 0,
  sessionSetup: 1,
  logoff: 2,
  treeConnect: 3,
  treeDisconnect: 4,
  create: 5,
  close: 6,
  read: 8,
  write: 9,
  ioctl: 11,
  echo: 13,
  queryDirectory: 14,
  queryInfo: 16,
  setInfo: 17,
} as const;

export const Flag = { response: 1, async: 2, signed: 8 } as const;

export const Status = {
  success: 0,
  pending: 0x00000103,
  bufferOverflow: 0x80000005,
  noMoreFiles: 0x80000006,
  invalidInfoClass: 0xc0000003,
  invalidParameter: 0xc000000d,
  accessDenied: 0xc0000022,
  endOfFile: 0xc0000011,
  moreProcessing: 0xc0000016,
  notFound: 0xc0000034,
  nameCollision: 0xc0000035,
  logonFailure: 0xc000006d,
  noSuchFile: 0xc000000f,
  diskFull: 0xc000007f,
  notSupported: 0xc00000bb,
  notEmpty: 0xc0000101,
} as const;

export const Attribute = {
  readOnly: 0x1,
  directory: 0x10,
  normal: 0x80,
  reparse: 0x400,
} as const;

/** NT status codes worth a plain sentence. */
const REASONS: Record<number, string> = {
  0xc000000f: "not found",
  0xc0000022: "permission denied",
  0xc0000033: "the name is not allowed",
  0xc0000034: "not found",
  0xc0000035: "something with that name is already there",
  0xc000003a: "the folder does not exist",
  0xc0000043: "the file is in use",
  0xc0000056: "the file is being deleted",
  0xc000006d: "the login was refused",
  0xc000006e: "the account is restricted",
  0xc000006f: "the account may not log in at this time",
  0xc0000071: "the password has expired",
  0xc0000072: "the account is disabled",
  0xc000007f: "the share is out of space",
  0xc00000ba: "it is a folder",
  0xc00000bb: "the server does not support it",
  0xc00000cc: "the share does not exist",
  0xc0000101: "the folder is not empty",
  0xc0000103: "it is not a folder",
  0xc0000121: "it is read only",
  0xc0000193: "the account has expired",
  0xc0000234: "the account is locked",
  0xc0000257: "the folder is on another server",
  0xc000035c: "the session has expired",
};

/** An answer the server gave with an error status. */
export class SmbStatusError extends Error {
  override name = "SmbStatusError";
  constructor(
    readonly status: number,
    what: string,
  ) {
    super(
      `Could not ${what}: ${
        REASONS[status] ?? `status 0x${status.toString(16).padStart(8, "0")}`
      }`,
    );
  }
}

export function badAnswer(): RemoteStopError {
  return new RemoteStopError(
    "The SMB server sent an answer that makes no sense, so the connection was closed",
  );
}

/** Reads fields with every length checked, since the server chose them. */
export class Reader {
  constructor(
    private readonly data: Buffer,
    private at = 0,
  ) {}

  private take(bytes: number): number {
    const from = this.at;
    if (from + bytes > this.data.length) throw badAnswer();
    this.at += bytes;
    return from;
  }
  skip(bytes: number): this {
    this.take(bytes);
    return this;
  }
  u8 = () => this.data.readUInt8(this.take(1));
  u16 = () => this.data.readUInt16LE(this.take(2));
  u32 = () => this.data.readUInt32LE(this.take(4));
  u64 = () => this.data.readBigUInt64LE(this.take(8));
  /** A size: a number that big files still fit in exactly. */
  size(): number {
    const value = this.u64();
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw badAnswer();
    return Number(value);
  }
  bytes(length: number): Buffer {
    const from = this.take(length);
    return this.data.subarray(from, from + length);
  }
  /** Moves to a 4 byte boundary, as NDR wants. */
  align4(): this {
    return this.skip((4 - (this.at % 4)) % 4);
  }
}

/** A part of a buffer at an offset the server gave. */
export function sliceAt(data: Buffer, offset: number, length: number): Buffer {
  if (offset < 0 || offset + length > data.length) throw badAnswer();
  return data.subarray(offset, offset + length);
}

type Field =
  | ["u8" | "u16" | "u32", number]
  | ["u64", bigint | number]
  | ["raw", Buffer]
  | ["zero", number];

const WIDTH = { u8: 1, u16: 2, u32: 4, u64: 8 } as const;

/** Builds a message from its fields in order. */
export function pack(...fields: Field[]): Buffer {
  let length = 0;
  for (const [kind, value] of fields) {
    length +=
      kind === "raw"
        ? (value as Buffer).length
        : kind === "zero"
          ? (value as number)
          : WIDTH[kind];
  }
  const out = Buffer.alloc(length);
  let at = 0;
  for (const [kind, value] of fields) {
    if (kind === "raw") at += (value as Buffer).copy(out, at);
    else if (kind === "zero") at += value as number;
    else {
      if (kind === "u8") out.writeUInt8(value as number, at);
      else if (kind === "u16") out.writeUInt16LE(value as number, at);
      else if (kind === "u32") out.writeUInt32LE(value as number, at);
      else out.writeBigUInt64LE(BigInt(value), at);
      at += WIDTH[kind];
    }
  }
  return out;
}

export const utf16 = (text: string) => Buffer.from(text, "utf16le");

const EPOCH_1601_MS = 11644473600000;

/** Windows time (100 ns steps since 1601), or null when it is not set. */
export function fileTime(value: bigint): Date | null {
  const ms = Number(value / 10000n) - EPOCH_1601_MS;
  const date = new Date(ms);
  return value === 0n || Number.isNaN(date.getTime()) ? null : date;
}

export const nowFileTime = () => BigInt(Date.now() + EPOCH_1601_MS) * 10000n;
