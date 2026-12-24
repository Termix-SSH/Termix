// Tar streams from a host's docker cp. They are untrusted: names that point
// outside the folder refuse the whole archive, links are only listed and never
// followed, and nothing is ever unpacked to a disk.
import type { Writable } from "node:stream";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { entries, Header, Pax, type ReadEntry } from "tar";

export const MAX_TREE_ENTRIES = 300_000;

export class UnsafeArchiveError extends Error {}
export class ArchiveLimitError extends Error {}

export interface TarNode {
  type: "file" | "directory" | "link";
  size: number;
  mode: number;
  uid: number;
  gid: number;
  uname: string;
  gname: string;
  mtime: number;
  linkTarget?: string;
}

/**
 * The path parts of an entry name, [] for the folder itself. Throws for an
 * absolute path, "..", or a NUL.
 */
export function entryParts(name: string): string[] {
  if (name.includes("\0") || name.startsWith("/")) {
    throw new UnsafeArchiveError("The archive has a path outside its folder");
  }
  const parts = name.split("/").filter((part) => part && part !== ".");
  if (parts.includes("..")) {
    throw new UnsafeArchiveError("The archive has a path outside its folder");
  }
  return parts;
}

const FILE_TYPES = new Set(["File", "OldFile", "ContiguousFile"]);

function nodeOf(entry: ReadEntry, type: TarNode["type"]): TarNode {
  return {
    type,
    size: type === "file" ? Number(entry.size) || 0 : 0,
    mode: (entry.mode ?? 0) & 0o7777,
    uid: entry.uid ?? 0,
    gid: entry.gid ?? 0,
    uname: entry.uname ?? "",
    gname: entry.gname ?? "",
    mtime: entry.mtime ? Math.floor(entry.mtime.getTime() / 1000) : 0,
    ...(type === "link" ? { linkTarget: entry.linkpath ?? "" } : {}),
  };
}

const EMPTY_DIR: TarNode = {
  type: "directory",
  size: 0,
  mode: 0o755,
  uid: 0,
  gid: 0,
  uname: "",
  gname: "",
  mtime: 0,
};

/** Every folder of an archive, keyed by its path ("" for the top one). */
export type TarTree = Map<string, Map<string, TarNode>>;

/** Lists an archive without keeping any file content. */
export async function readTree(
  input: AsyncIterable<Uint8Array>,
  maxEntries = MAX_TREE_ENTRIES,
): Promise<TarTree> {
  const tree: TarTree = new Map([["", new Map()]]);
  let count = 0;

  const folder = (parts: string[]): Map<string, TarNode> => {
    const key = parts.join("/");
    let found = tree.get(key);
    if (!found) {
      const parent = folder(parts.slice(0, -1));
      const name = parts[parts.length - 1];
      if (parent.get(name)?.type !== "directory") {
        parent.set(name, { ...EMPTY_DIR });
      }
      found = new Map();
      tree.set(key, found);
    }
    return found;
  };

  for await (const entry of entries(input)) {
    const parts = entryParts(entry.path);
    if (parts.length === 0) continue;
    if (++count > maxEntries) {
      throw new ArchiveLimitError("There are too many files here to list");
    }
    const parent = parts.slice(0, -1);
    const name = parts[parts.length - 1];
    if (entry.type === "Directory") {
      folder(parent).set(name, nodeOf(entry, "directory"));
      folder(parts);
    } else if (entry.type === "SymbolicLink") {
      folder(parent).set(name, nodeOf(entry, "link"));
    } else if (entry.type === "Link") {
      let target: string[];
      try {
        target = entryParts(entry.linkpath ?? "");
      } catch {
        continue;
      }
      const same = tree
        .get(target.slice(0, -1).join("/"))
        ?.get(target[target.length - 1]);
      folder(parent).set(name, {
        ...nodeOf(entry, "file"),
        size: same?.type === "file" ? same.size : 0,
      });
    } else if (FILE_TYPES.has(entry.type)) {
      folder(parent).set(name, nodeOf(entry, "file"));
    }
    // Devices, sockets and pipes are not files anyone can copy.
  }
  return tree;
}

/** The first entry, which for `docker cp host:/a/b -` is b itself. */
export async function readHead(
  input: AsyncIterable<Uint8Array>,
): Promise<TarNode | null> {
  for await (const entry of entries(input)) {
    entryParts(entry.path);
    if (entry.type === "Directory") return nodeOf(entry, "directory");
    if (entry.type === "SymbolicLink") return nodeOf(entry, "link");
    return nodeOf(entry, "file");
  }
  return null;
}

async function* slice(
  body: AsyncIterable<Uint8Array>,
  start: number,
  length: number,
) {
  let skip = start;
  let left = length;
  for await (const chunk of body) {
    if (left <= 0) return;
    if (skip >= chunk.length) {
      skip -= chunk.length;
      continue;
    }
    const part = chunk.subarray(skip, skip + Math.min(left, chunk.length));
    skip = 0;
    left -= part.length;
    yield part;
  }
}

/**
 * Writes the one file of an archive into sink, from byte `start`, and ends
 * the sink. False when the archive holds nothing.
 */
export async function copyFileTo(
  input: AsyncIterable<Uint8Array>,
  sink: Writable,
  start = 0,
  length = Number.MAX_SAFE_INTEGER,
): Promise<boolean> {
  for await (const entry of entries(input)) {
    const parts = entryParts(entry.path);
    if (parts.length !== 1 || !FILE_TYPES.has(entry.type)) {
      throw new UnsafeArchiveError("That is not a regular file");
    }
    const body = entry.body as unknown as AsyncIterable<Uint8Array>;
    await pipeline(Readable.from(slice(body, start, length)), sink);
    return true;
  }
  return false;
}

const BLOCK = 512;
export const TAR_END = new Uint8Array(BLOCK * 2);
export const tarPadding = (size: number) =>
  new Uint8Array((BLOCK - (size % BLOCK)) % BLOCK);

/** The header blocks of one file or folder, to send into docker cp. */
export function tarHeader(entry: {
  path: string;
  type: "File" | "Directory";
  size: number;
  mode: number;
  uid: number;
  gid: number;
}): Uint8Array {
  const data = { ...entry, mtime: new Date() };
  const block = new Uint8Array(BLOCK);
  const header = new Header(data);
  if (!header.encode(block)) return block;
  const extended = new Pax(data).encode();
  const both = new Uint8Array(extended.length + BLOCK);
  both.set(extended);
  both.set(block, extended.length);
  return both;
}
