/** Lists a folder and everything in it for a folder sync, on either side. */
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import {
  MAX_SYNC_ENTRIES,
  type SyncEntry,
  type SyncEntryType,
  type SyncSide,
  type SyncTree,
} from "../../../types/folder-sync.js";
import { badIgnoreLine, ignoreRules } from "../../../types/ignore-patterns.js";

const FOLDERS_AT_ONCE = 16;
const STATS_AT_ONCE = 64;

export interface FoundEntry {
  name: string;
  type: SyncEntryType;
  size: number;
  modified: number;
}

export interface TreeSource {
  /** The entries of a folder below the root, "" for the root itself. */
  list: (folder: string) => Promise<FoundEntry[]>;
  /** Whether a path with its letters in the other case is the same file. */
  isSame: (original: string, swapped: string) => Promise<boolean>;
  root: string;
  windows: boolean;
}

export class TooManyFilesError extends Error {}

/** Null when the lines are usable patterns, else why they are not. */
export function ignoreProblem(ignore: unknown): string | null {
  if (
    !Array.isArray(ignore) ||
    !ignore.every((line) => typeof line === "string") ||
    badIgnoreLine(ignore) !== null
  )
    return "The ignore patterns are not valid";
  return null;
}

/** The same letters with upper and lower case swapped. */
export function swapCase(text: string): string {
  return [...text]
    .map((char) => {
      const upper = char.toUpperCase();
      return char === upper ? char.toLowerCase() : upper;
    })
    .join("");
}

/**
 * Walks breadth first, several folders at a time. Links are listed and never
 * followed. A folder that can't be read is marked, and only the root failing
 * is an error, so a sync never takes an unreadable folder for an empty one.
 */
export async function walkTree(
  source: TreeSource,
  ignore: string[],
  signal: AbortSignal,
  onEntries: (entries: SyncEntry[]) => Promise<void> | void,
): Promise<SyncSide> {
  const ignored = ignoreRules(ignore);
  const folders = [""];
  let count = 0;
  let sample = /\p{L}/u.test(source.root) ? "" : null;

  const visit = async (folder: string, isRoot: boolean) => {
    let found: FoundEntry[];
    try {
      found = await source.list(folder);
    } catch (error) {
      if (isRoot || signal.aborted) throw error;
      await onEntries([
        { path: folder, type: "folder", size: 0, modified: 0, unread: true },
      ]);
      return;
    }
    const entries: SyncEntry[] = [];
    for (const { name, ...rest } of found) {
      // A server could send anything as a name.
      if (!name || name === "." || name === ".." || /[/\0]/.test(name))
        continue;
      const full = folder ? `${folder}/${name}` : name;
      sample ??= /\p{L}/u.test(name) ? full : null;
      const entry: SyncEntry = { path: full, ...rest };
      if (ignored(full, rest.type === "folder")) entry.ignored = true;
      else if (rest.type === "folder") folders.push(full);
      entries.push(entry);
    }
    count += entries.length;
    if (count > MAX_SYNC_ENTRIES) throw new TooManyFilesError();
    if (entries.length) await onEntries(entries);
  };

  await visit(folders.shift()!, true);
  while (folders.length) {
    signal.throwIfAborted();
    const batch = folders.splice(0, FOLDERS_AT_ONCE);
    await Promise.all(batch.map((folder) => visit(folder, false)));
  }

  let ignoreCase = source.windows;
  if (!ignoreCase && sample !== null) {
    const probe = sample
      ? `${source.root.replace(/(?<!\/)\/+$/, "")}/${sample}`
      : source.root;
    const other = swapCase(probe);
    ignoreCase =
      other !== probe && (await source.isSame(probe, other).catch(() => false));
  }
  return { ignoreCase, windows: source.windows };
}

function localSource(root: string): TreeSource {
  return {
    root,
    windows: process.platform === "win32",
    isSame: async (original, swapped) => {
      const [a, b] = await Promise.all([fsp.stat(original), fsp.stat(swapped)]);
      return a.dev === b.dev && a.ino === b.ino;
    },
    list: async (folder) => {
      const dir = path.join(root, folder);
      const dirents = await fsp.readdir(dir, { withFileTypes: true });
      const entries: FoundEntry[] = [];
      for (let i = 0; i < dirents.length; i += STATS_AT_ONCE) {
        const batch = dirents.slice(i, i + STATS_AT_ONCE).map(async (item) => {
          const type: SyncEntryType = item.isSymbolicLink()
            ? "link"
            : item.isDirectory()
              ? "folder"
              : item.isFile()
                ? "file"
                : "other";
          const stat = await fsp
            .lstat(path.join(dir, item.name))
            .catch(() => null);
          // Gone since the folder was read.
          if (!stat) return null;
          return {
            name: item.name,
            type,
            size: type === "file" ? stat.size : 0,
            modified: stat.mtimeMs,
          };
        });
        for (const entry of await Promise.all(batch))
          if (entry) entries.push(entry);
      }
      return entries;
    },
  };
}

/** The tree of a folder on this computer. */
export async function localTree(
  folder: unknown,
  ignore: string[],
  signal: AbortSignal,
): Promise<SyncTree> {
  if (typeof folder !== "string" || !path.isAbsolute(folder))
    throw new Error("A local absolute path is required");
  const entries: SyncEntry[] = [];
  const side = await walkTree(
    localSource(path.normalize(folder)),
    ignore,
    signal,
    (more) => {
      for (const entry of more) entries.push(entry);
    },
  );
  return { ...side, entries };
}

/** SHA-256 of files on this computer. Null for one that can't be read. */
export async function localHashes(
  files: string[],
  signal: AbortSignal,
): Promise<Array<string | null>> {
  const hashes: Array<string | null> = [];
  for (const file of files) {
    signal.throwIfAborted();
    const hash = crypto.createHash("sha256");
    try {
      const stream = fs.createReadStream(file, {
        signal,
        highWaterMark: 1024 * 1024,
      });
      for await (const chunk of stream) hash.update(chunk as Buffer);
      hashes.push(hash.digest("hex"));
    } catch {
      signal.throwIfAborted();
      hashes.push(null);
    }
  }
  return hashes;
}
