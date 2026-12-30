import { Attribute, badAnswer, fileTime, Reader } from "./wire.js";

/** The kinds of listing we ask for. The second one has file ids in it. */
export const FILE_BOTH_DIRECTORY = 3;
export const FILE_ID_BOTH_DIRECTORY = 37;

/** Bytes in a row before the name. */
const ROW = 94;
const ROW_WITH_ID = 104;

const REPARSE_LINKS = new Set([0xa000000c, 0xa0000003]);

/** Servers without ids send one of these. */
const NO_ID = new Set([0n, 0xffffffffffffffffn]);

export interface SmbEntry {
  name: string;
  size: number;
  modified: Date | null;
  isDirectory: boolean;
  readOnly: boolean;
  /** A symlink or junction, which must not be followed when deleting. */
  isLink: boolean;
  /** The same for two names of one thing. */
  id?: bigint;
}

export interface Listing {
  entries: SmbEntry[];
  /** The id of the folder, and of the one it really is in. */
  self?: bigint;
  above?: bigint;
}

/** Reads the rows of one QUERY_DIRECTORY answer. */
export function readPage(page: Buffer, kind: number, into: Listing): void {
  const withId = kind === FILE_ID_BOTH_DIRECTORY;
  const start = withId ? ROW_WITH_ID : ROW;
  for (let at = 0; ;) {
    const read = new Reader(page, at);
    const next = read.u32();
    const modified = read.skip(4 + 16).u64();
    const size = read.skip(8).size();
    const attributes = read.skip(8).u32();
    const nameLength = read.u32();
    const tag = read.u32();
    read.skip(1 + 1 + 24);
    const sent = withId ? read.skip(2).u64() : 0n;
    const id = NO_ID.has(sent) ? undefined : sent;
    const name = read.bytes(nameLength).toString("utf16le");
    if (name === ".") into.self = id;
    else if (name === "..") into.above = id;
    else {
      into.entries.push({
        name,
        size,
        modified: fileTime(modified),
        isDirectory: (attributes & Attribute.directory) !== 0,
        readOnly: (attributes & Attribute.readOnly) !== 0,
        isLink:
          (attributes & Attribute.reparse) !== 0 && REPARSE_LINKS.has(tag),
        id,
      });
    }
    if (next === 0) return;
    // Rows may not overlap, or one small page could make a huge list.
    if (next < start + nameLength) throw badAnswer();
    at += next;
  }
}
