import crypto from "node:crypto";
import path from "node:path";
import type { SFTPWrapper, Stats } from "ssh2";
import { trimEnd } from "./trim.js";
import { sftpWithin } from "./session.js";

interface TrashItem {
  id: string;
  name: string;
  originalPath: string;
  isDirectory: boolean;
  deletedAt: string;
  size: number;
}

type StoredTrashItem = TrashItem & { trashPath: string };

const TRASH_DIR = ".termix-trash";
const ID_PATTERN = /^[0-9a-f-]{36}$/i;
const SFTP_CALL_TIMEOUT_MS = 30_000;
const LIST_AT_ONCE = 16;
/** A note this young may belong to an item still on its way. */
const MOVING_MS = 60 * 60_000;

function call<T>(
  run: (done: (error: Error | null | undefined, value: T) => void) => void,
) {
  return sftpWithin(
    new Promise<T>((resolve, reject) => {
      run((error, value) => (error ? reject(error) : resolve(value)));
    }),
    SFTP_CALL_TIMEOUT_MS,
    "SFTP request",
  );
}

function stat(sftp: SFTPWrapper, target: string) {
  return call<Stats>((done) => sftp.stat(target, done));
}

function lstat(sftp: SFTPWrapper, target: string) {
  return call<Stats>((done) => sftp.lstat(target, done));
}

function readdir(sftp: SFTPWrapper, target: string) {
  return call<import("ssh2").FileEntry[]>((done) => sftp.readdir(target, done));
}

function readFile(sftp: SFTPWrapper, target: string) {
  return call<Buffer>((done) => sftp.readFile(target, done));
}

function writeFile(sftp: SFTPWrapper, target: string, data: string) {
  return call<void>((done) => sftp.writeFile(target, data, done));
}

function rename(sftp: SFTPWrapper, from: string, to: string) {
  return call<void>((done) => sftp.rename(from, to, done));
}

function unlink(sftp: SFTPWrapper, target: string) {
  return call<void>((done) => sftp.unlink(target, done));
}

function mkdir(sftp: SFTPWrapper, target: string) {
  return call<void>((done) => sftp.mkdir(target, done));
}

function rmdir(sftp: SFTPWrapper, target: string) {
  return call<void>((done) => sftp.rmdir(target, done));
}

async function exists(sftp: SFTPWrapper, target: string) {
  try {
    await stat(sftp, target);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether an item is there, also a link that points nowhere. Only "no such
 * file" counts as gone: any other error must not make the trash forget it.
 */
async function itemExists(sftp: SFTPWrapper, target: string) {
  try {
    await lstat(sftp, target);
    return true;
  } catch (error) {
    if ((error as { code?: number })?.code === 2) return false;
    throw error;
  }
}

async function ensureDirectory(sftp: SFTPWrapper, target: string) {
  // Usually there already: one round trip instead of one per segment.
  if (await exists(sftp, target)) return;
  const normalized = target.replace(/\\/g, "/");
  const root = normalized.startsWith("/") ? "/" : "";
  const parts = normalized.split("/").filter(Boolean);
  let current = root;
  for (const part of parts) {
    current =
      current === "/" ? `/${part}` : current ? `${current}/${part}` : part;
    if (await exists(sftp, current)) continue;
    try {
      await mkdir(sftp, current);
    } catch (error) {
      // Another call made it first; SFTP only says "Failure".
      if (!(await exists(sftp, current))) throw error;
    }
  }
}

export async function removeTree(
  sftp: SFTPWrapper,
  target: string,
  shouldStop: () => boolean = () => false,
): Promise<void> {
  if (shouldStop()) throw new Error("Cancelled");
  try {
    const targetStat = await lstat(sftp, target);
    if (!targetStat.isDirectory()) {
      await unlink(sftp, target);
      return;
    }
    for (const entry of await readdir(sftp, target)) {
      if (entry.filename === "." || entry.filename === "..") continue;
      if (entry.filename.includes("/") || entry.filename.includes("\0"))
        throw new Error("Invalid directory entry");
      await removeTree(
        sftp,
        path.posix.join(target, entry.filename),
        shouldStop,
      );
    }
    if (shouldStop()) throw new Error("Cancelled");
    await rmdir(sftp, target);
  } catch (error) {
    if ((error as { code?: number })?.code !== 2) throw error;
  }
}

type TrashDirs = { root: string; files: string; info: string };

// The trash folders of a channel do not move while it is open, and finding
// them costs several round trips, which made every delete slow on a remote
// host (#1390).
const trashDirsByChannel = new WeakMap<SFTPWrapper, Promise<TrashDirs>>();

function trashPaths(sftp: SFTPWrapper): Promise<TrashDirs> {
  let dirs = trashDirsByChannel.get(sftp);
  if (!dirs) {
    dirs = findTrashPaths(sftp);
    trashDirsByChannel.set(sftp, dirs);
    dirs.catch(() => trashDirsByChannel.delete(sftp));
  }
  return dirs;
}

async function findTrashPaths(sftp: SFTPWrapper): Promise<TrashDirs> {
  const home = await call<string>((done) => sftp.realpath(".", done));
  const root = path.posix.join(home.replace(/\\/g, "/"), TRASH_DIR);
  const files = path.posix.join(root, "files");
  const info = path.posix.join(root, "info");
  await Promise.all([
    ensureDirectory(sftp, files),
    ensureDirectory(sftp, info),
  ]);
  // What people deleted is nobody else's business.
  await call<void>((done) => sftp.chmod(root, 0o700, done)).catch(() => {});
  return { root, files, info };
}

function isSafeTrashSource(itemPath: string, trashRoot: string) {
  const normalized = path.posix.normalize(itemPath.replace(/\\/g, "/"));
  const root = path.posix.normalize(trashRoot);
  return (
    normalized !== "." &&
    normalized !== "/" &&
    !/^[A-Za-z]:\/?$/.test(normalized) &&
    normalized !== root &&
    !normalized.startsWith(`${root}/`)
  );
}

function publicItem(item: StoredTrashItem): TrashItem {
  const { trashPath: _trashPath, ...result } = item;
  return result;
}

async function readStoredItem(
  sftp: SFTPWrapper,
  dirs: TrashDirs,
  id: string,
): Promise<StoredTrashItem> {
  if (!ID_PATTERN.test(id)) throw new Error("Invalid trash item id");
  const parsed = JSON.parse(
    (await readFile(sftp, path.posix.join(dirs.info, `${id}.json`))).toString(
      "utf8",
    ),
  ) as StoredTrashItem;
  if (
    parsed.id !== id ||
    parsed.trashPath !== path.posix.join(dirs.files, id) ||
    !isSafeTrashSource(parsed.originalPath, dirs.root)
  ) {
    throw new Error("Invalid trash metadata");
  }
  return parsed;
}

export async function moveToTrash(
  sftp: SFTPWrapper,
  requestedPath: string,
): Promise<TrashItem> {
  // With a slash at the end a link would be followed.
  const itemPath = trimEnd(requestedPath);
  const dirs = await trashPaths(sftp);
  if (!isSafeTrashSource(itemPath, dirs.root)) {
    throw new Error("This path cannot be moved to trash");
  }
  const itemStat = await lstat(sftp, itemPath);
  const id = crypto.randomUUID();
  const trashPath = path.posix.join(dirs.files, id);
  const item: StoredTrashItem = {
    id,
    name: path.posix.basename(itemPath.replace(/\\/g, "/")),
    originalPath: itemPath,
    trashPath,
    isDirectory: itemStat.isDirectory(),
    deletedAt: new Date().toISOString(),
    size: itemStat.size,
  };

  // The note comes first: without it nobody finds the item in the trash.
  const infoPath = path.posix.join(dirs.info, `${id}.json`);
  try {
    await writeFile(sftp, infoPath, JSON.stringify(item));
    await rename(sftp, itemPath, trashPath);
  } catch (error) {
    // A lost answer may hide that the item did move.
    if (!(await itemExists(sftp, trashPath).catch(() => true)))
      await unlink(sftp, infoPath).catch(() => {});
    throw error;
  }
  return publicItem(item);
}

/** Runs work for every entry, a few at a time: each costs round trips. */
async function forEachFew<T>(
  entries: T[],
  concurrency: number,
  work: (entry: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, entries.length) }, async () => {
      while (next < entries.length) {
        const index = next++;
        await work(entries[index], index);
      }
    }),
  );
}

// Results keep input order; a failing item never affects the others. Once
// shouldStop() is true no further item is started; those report "Cancelled".
export async function moveManyToTrash(
  sftp: SFTPWrapper,
  paths: string[],
  concurrency: number,
  shouldStop: () => boolean = () => false,
): Promise<Array<{ path: string; item?: TrashItem; error?: string }>> {
  const results: Array<{ path: string; item?: TrashItem; error?: string }> =
    paths.map((p) => ({ path: p }));
  await forEachFew(paths, Math.max(1, concurrency), async (target, i) => {
    if (shouldStop()) {
      results[i].error = "Cancelled";
      return;
    }
    try {
      results[i].item = await moveToTrash(sftp, target);
    } catch (error) {
      results[i].error = (error as Error).message;
    }
  });
  return results;
}

export async function listTrash(
  sftp: SFTPWrapper,
  retentionDays: number,
): Promise<TrashItem[]> {
  const dirs = await trashPaths(sftp);
  const cutoff = Date.now() - retentionDays * 86_400_000;
  const items: TrashItem[] = [];
  await forEachFew(
    await readdir(sftp, dirs.info),
    LIST_AT_ONCE,
    async (entry) => {
      if (!entry.filename.endsWith(".json")) return;
      const id = entry.filename.slice(0, -5);
      try {
        const item = await readStoredItem(sftp, dirs, id);
        if (new Date(item.deletedAt).getTime() < cutoff) {
          if (await itemExists(sftp, item.trashPath))
            await removeTree(sftp, item.trashPath);
          await unlink(sftp, path.posix.join(dirs.info, entry.filename));
          return;
        }
        if (await itemExists(sftp, item.trashPath))
          items.push(publicItem(item));
        else if (Date.now() - new Date(item.deletedAt).getTime() > MOVING_MS)
          await unlink(sftp, path.posix.join(dirs.info, entry.filename));
      } catch {
        // Ignore corrupt metadata without exposing arbitrary paths to deletion.
      }
    },
  );
  return items.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

export async function restoreTrashItem(sftp: SFTPWrapper, id: string) {
  const dirs = await trashPaths(sftp);
  const item = await readStoredItem(sftp, dirs, id);
  if (await itemExists(sftp, item.originalPath)) {
    throw new Error("A file already exists at the original path");
  }
  await rename(sftp, item.trashPath, item.originalPath);
  await unlink(sftp, path.posix.join(dirs.info, `${id}.json`));
  return publicItem(item);
}

export async function permanentlyDeleteTrashItem(
  sftp: SFTPWrapper,
  id: string,
) {
  const dirs = await trashPaths(sftp);
  const item = await readStoredItem(sftp, dirs, id);
  if (await itemExists(sftp, item.trashPath))
    await removeTree(sftp, item.trashPath);
  await unlink(sftp, path.posix.join(dirs.info, `${id}.json`));
}

export async function emptyTrash(sftp: SFTPWrapper) {
  const items = await listTrash(sftp, 365_000);
  await forEachFew(items, LIST_AT_ONCE, (item) =>
    permanentlyDeleteTrashItem(sftp, item.id),
  );
  return items.length;
}
