import { trimEnd } from "../../trim.js";
import { badAnswer, pack, Reader, utf16 } from "./wire.js";

/** Share names through the srvsvc pipe, from MS-RPCE and MS-SRVS. */

const SRVSVC = Buffer.from("c84f324b7016d30112785a47bf6ee188", "hex");
const NDR = Buffer.from("045d888aeb1cc9119fe808002b104860", "hex");
const MAX_SHARES = 10_000;
const DISK = 0;

const rpc = (kind: number, body: Buffer): Buffer =>
  pack(
    ["u8", 5],
    ["u8", 0],
    ["u8", kind],
    // First and last piece.
    ["u8", 3],
    ["u32", 0x10],
    ["u16", 16 + body.length],
    ["u16", 0],
    ["u32", 1],
    ["raw", body],
  );

export function bindRequest(): Buffer {
  return rpc(
    11,
    pack(
      ["u16", 4280],
      ["u16", 4280],
      ["u32", 0],
      ["u8", 1],
      ["zero", 3],
      ["u16", 0],
      ["u8", 1],
      ["u8", 0],
      ["raw", SRVSVC],
      ["u32", 3],
      ["raw", NDR],
      ["u32", 2],
    ),
  );
}

/** NetrShareEnum at level 1: names, kinds and comments. */
export function shareEnumRequest(): Buffer {
  const server = utf16("\\\\localhost\0");
  const chars = server.length / 2;
  const args = pack(
    ["u32", 0x20000],
    ["u32", chars],
    ["u32", 0],
    ["u32", chars],
    ["raw", server],
    ["zero", (4 - (server.length % 4)) % 4],
    ["u32", 1],
    ["u32", 1],
    ["u32", 0x20004],
    ["u32", 0],
    ["u32", 0],
    ["u32", 0xffffffff],
    ["u32", 0],
  );
  return rpc(
    0,
    pack(["u32", args.length], ["u16", 0], ["u16", 15], ["raw", args]),
  );
}

/** The disk shares in a NetrShareEnum answer. */
export function readShares(answer: Buffer): string[] {
  if (answer.length < 24 || answer[2] !== 2) throw badAnswer();
  const read = new Reader(Buffer.from(answer.subarray(24)));
  // Level, union level, container pointer, count and array pointer.
  if (read.u32() !== 1) throw badAnswer();
  read.skip(8);
  const count = read.u32();
  const array = read.u32();
  if (count === 0 || array === 0) return [];
  if (count > MAX_SHARES || read.u32() !== count) throw badAnswer();
  const rows: Array<[name: number, kind: number, comment: number]> = [];
  for (let i = 0; i < count; i++) {
    rows.push([read.u32(), read.u32(), read.u32()]);
  }
  const text = (pointer: number) => {
    if (pointer === 0) return "";
    const chars = read.skip(8).u32();
    const value = read.bytes(chars * 2).toString("utf16le");
    read.align4();
    return trimEnd(value, "\0");
  };
  const names: string[] = [];
  for (const [namePointer, kind, comment] of rows) {
    const name = text(namePointer);
    text(comment);
    if ((kind & 0xffff) === DISK && name) names.push(name);
  }
  return names;
}
