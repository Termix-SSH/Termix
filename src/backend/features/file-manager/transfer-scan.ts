import type { SFTPWrapper, Stats } from "ssh2";
import { isWindowsSftpPath } from "../shared/sftp-paths.js";
import { joinPath } from "./open-session.js";
import { basename, normalizeSftpPath } from "./transfer-paths.js";
import {
  SFTP_OPEN_READ,
  promisifySftpClose,
  promisifySftpLstat,
  promisifySftpOpen,
  promisifySftpStat,
} from "./sftp-promisify.js";
import { listFolder } from "./transfer-sftp-dir.js";
import { isPermissionError } from "./transfer-host-utils.js";

export interface TransferEntry {
  sourcePath: string;
  destPath: string;
  /** "other" is what can't be copied: devices, sockets, closed folders. */
  kind: "file" | "folder" | "link" | "other";
  mode: number;
  size: number;
  /** Seconds since 1970. */
  mtime: number;
  /** One of the picked items, not something inside them. */
  root: boolean;
}

export interface TransferRoot {
  sourcePath: string;
  destPath: string;
}

export interface TransferScan {
  entries: TransferEntry[];
  /** Picked links. What they point at is copied, a move removes only them. */
  linkedRoots: Set<string>;
}

function kindOf(stats: Stats): TransferEntry["kind"] {
  if (stats.isFile()) return "file";
  if (stats.isDirectory()) return "folder";
  return stats.isSymbolicLink() ? "link" : "other";
}

/** Follows a link, since the person picked it. */
export async function statSource(
  sftp: SFTPWrapper,
  path: string,
): Promise<Stats> {
  try {
    return await promisifySftpStat(sftp, path);
  } catch (error) {
    if ((error as { code?: unknown }).code !== 2) throw error;
    throw new Error(`Source not found: ${path}`, { cause: error });
  }
}

/**
 * Everything below the picked items, folders before what is in them. Links
 * inside a folder stay links and are never followed.
 */
export async function scanSource(
  sftp: SFTPWrapper,
  roots: TransferRoot[],
  checkpoint: () => void = () => {},
): Promise<TransferScan> {
  const entries: TransferEntry[] = [];
  const linkedRoots = new Set<string>();

  const add = async (
    sourcePath: string,
    destPath: string,
    stats: Stats,
    root: boolean,
  ): Promise<void> => {
    const sourceName = sourcePath.slice(sourcePath.lastIndexOf("/") + 1);
    const entry: TransferEntry = {
      sourcePath,
      destPath,
      // Windows would read a backslash in a name as a folder.
      kind:
        isWindowsSftpPath(destPath) && sourceName.includes("\\")
          ? "other"
          : kindOf(stats),
      mode: stats.mode & 0o7777,
      size: stats.isFile() ? stats.size : 0,
      mtime: stats.mtime,
      root,
    };
    entries.push(entry);
    if (entry.kind !== "folder") return;
    checkpoint();
    let children;
    try {
      children = await listFolder(sftp, sourcePath);
    } catch (error) {
      if (root || !isPermissionError(error as Error)) throw error;
      entry.kind = "other";
      return;
    }
    for (const { filename, attrs } of children) {
      await add(
        `${sourcePath}/${filename}`,
        `${destPath}/${filename}`,
        attrs,
        false,
      );
    }
  };

  for (const { sourcePath, destPath } of roots) {
    const stats = await statSource(sftp, sourcePath);
    if ((await promisifySftpLstat(sftp, sourcePath)).isSymbolicLink())
      linkedRoots.add(sourcePath);
    await add(sourcePath, destPath, stats, true);
  }
  return { entries, linkedRoots };
}

/** Where each picked item goes when they are copied into a folder. */
export const rootsInto = (
  sourcePaths: string[],
  folder: string,
): TransferRoot[] =>
  sourcePaths.map((sourcePath) => ({
    sourcePath,
    destPath: joinPath(normalizeSftpPath(folder), basename(sourcePath)),
  }));

/** True when nothing below the picked items was added, removed or changed. */
export function sameTree(before: TransferScan, now: TransferScan): boolean {
  const key = ({ sourcePath, kind, size, mtime }: TransferEntry) =>
    // Reading a folder's time is no help: it moves when a name inside does.
    JSON.stringify([sourcePath, kind, size, kind === "folder" ? 0 : mtime]);
  const known = new Set(before.entries.map(key));
  return (
    before.entries.length === now.entries.length &&
    before.linkedRoots.size === now.linkedRoots.size &&
    now.entries.every((entry) => known.has(key(entry)))
  );
}

/** True when a copy has every item, with the same sizes. */
export function sameShape(source: TransferScan, copy: TransferScan): boolean {
  const key = ({ destPath, kind, size }: TransferEntry) =>
    JSON.stringify([destPath, kind, size]);
  const there = new Set(copy.entries.map(key));
  return (
    source.entries.length === copy.entries.length &&
    source.entries.every((entry) => there.has(key(entry)))
  );
}

export async function readSftpSample(
  sftp: SFTPWrapper,
  path: string,
  fileSize: number,
): Promise<Buffer> {
  const sampleSize = Math.min(64 * 1024, fileSize);
  const position = Math.max(0, Math.floor((fileSize - sampleSize) / 2));
  const handle = await promisifySftpOpen(sftp, path, SFTP_OPEN_READ, 0o666);
  try {
    const buffer = Buffer.alloc(sampleSize);
    const bytesRead = await new Promise<number>((resolve, reject) => {
      sftp.read(handle, buffer, 0, sampleSize, position, (err, count) => {
        if (err) reject(err);
        else resolve(count);
      });
    });
    return buffer.subarray(0, bytesRead);
  } finally {
    await promisifySftpClose(sftp, handle).catch(() => {});
  }
}
