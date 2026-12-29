import { createHash, randomUUID } from "node:crypto";
import { getErrorMessage } from "../../utils/error-message.js";
import { createFileReadStream } from "./download-stream.js";
import { NoSaveShellError, stageSave } from "./save-file.js";
import {
  promisifySftpChmod,
  promisifySftpLstat,
  promisifySftpMkdir,
  promisifySftpStat,
} from "./sftp-promisify.js";
import { linkCalls, replaceLink, sftpLink } from "./sftp-link.js";
import { speedLimits } from "./speed-limit.js";
import { transferFileData } from "./transfer-copy-segments.js";
import { isRecoverableTransferError } from "./transfer-errors.js";
import { IntegrityError } from "./transfer-integrity.js";
import { madeBy } from "./transfer-made.js";
import { basename, dirname } from "./transfer-paths.js";
import type { TransferEntry } from "./transfer-scan.js";
import {
  dropTransferSides,
  openTransferSides,
  type TransferReconnectContext,
  type TransferSides,
} from "./transfer-sessions.js";
import { activeXferControls, throwIfCancelled } from "./transfer-state.js";
import {
  createEmptyXferStats,
  type PipelinedXferStats,
} from "./transfer-stats.js";
import { verifyTransferredFile } from "./transfer-verify.js";
import {
  createPart,
  lstatOrNull,
  NoPartError,
  partSize,
  placePart,
  type PartTarget,
} from "./upload-parts.js";

/** This one item can't be copied. The others still can. */
export class ItemError extends Error {}

export class SameFileError extends Error {
  constructor(path: string) {
    super(`The source and the destination are the same: ${path}`);
  }
}

/**
 * Two hosts can be the same machine, where a move onto itself would remove
 * the only copy. A file just made on one side then shows up on the other.
 */
async function isSamePlace(
  sides: TransferSides,
  sourcePath: string,
  { part, target }: PartTarget,
): Promise<boolean> {
  if (basename(sourcePath).toLowerCase() !== basename(target).toLowerCase())
    return false;
  const seen = `${dirname(sourcePath).replace(/\/$/, "")}/${basename(part)}`;
  return (await lstatOrNull(sides.sourceSftp, seen)) !== null;
}

interface FileCopy {
  sourcePath: string;
  destPath: string;
  /** Picked by the person, so a link there is followed. */
  root: boolean;
}

/**
 * Copies one file beside its destination, compares it, and only then gives it
 * the name. An old file with that name is there until that moment.
 */
export async function copyFile(
  reconnect: TransferReconnectContext,
  sides: TransferSides,
  file: FileCopy,
  options: {
    onBytes: (bytes: number) => void;
    parallelSegmentCount?: number;
  },
): Promise<PipelinedXferStats & { size: number }> {
  const { transferId } = reconnect;
  const { sourcePath, destPath } = file;
  const made = madeBy(transferId);
  const source = await promisifySftpStat(sides.sourceSftp, sourcePath);
  if (!source.isFile()) throw new ItemError(`${sourcePath} is not a file`);
  const { size } = source;

  if (made.placed.has(destPath)) {
    // A retry: this one was done before the connection went away.
    try {
      await verifyTransferredFile(reconnect, sourcePath, destPath);
      options.onBytes(size);
      return { ...createEmptyXferStats(), size };
    } catch (error) {
      if (!(error instanceof IntegrityError)) throw error;
      made.placed.delete(destPath);
    }
  }

  const id = createHash("sha256")
    .update(`${transferId}\0${destPath}`)
    .digest("hex")
    .slice(0, 24);
  let place: PartTarget & { replaces: boolean };
  try {
    place = await createPart(sides.destSftp, destPath, {
      overwrite: true,
      uploadRoot: file.root ? undefined : dirname(destPath),
      resume: { id, mode: 0o600 },
    });
  } catch (error) {
    if (!(error instanceof NoPartError)) throw error;
    const stats = await promisifySftpStat(sides.destSftp, destPath);
    if (!stats.isFile())
      throw new ItemError(`There is a folder with this name: ${destPath}`, {
        cause: error,
      });
    await writeInPlace(reconnect, sides, sourcePath, destPath);
    options.onBytes(size);
    return { ...createEmptyXferStats(), bytes: size, size };
  }
  made.parts.add(place.part);
  if (place.replaces && (await isSamePlace(sides, sourcePath, place)))
    throw new SameFileError(sourcePath);

  const stats = await transferFileData({
    sides,
    sourcePath,
    destPath: place.part,
    fileSize: size,
    onBytes: options.onBytes,
    reconnect,
    parallelSegmentCount: options.parallelSegmentCount,
  });
  await verifyTransferredFile(reconnect, sourcePath, place.part);
  throwIfCancelled(transferId);

  const put = async () => {
    const { destSftp } = await openTransferSides(reconnect);
    if ((await partSize(destSftp, place.part)) === null) {
      // The first try took place, only its answer got lost.
      const now = await lstatOrNull(destSftp, place.target);
      if (now?.size === size) return;
    }
    if (!place.replaces)
      await promisifySftpChmod(
        destSftp,
        place.part,
        source.mode & 0o7777,
      ).catch(rethrowLost);
    await placePart(destSftp, place, {
      overwrite: true,
      modified: source.mtime * 1000,
    });
  };
  await put().catch(async (error) => {
    if (!isRecoverableTransferError(error)) throw error;
    await dropTransferSides(reconnect, 1, getErrorMessage(error));
    await put();
  });
  made.parts.delete(place.part);
  made.placed.add(destPath);
  if (!place.replaces) made.items.add(destPath);
  return { ...stats, size };
}

/** Not every disk keeps modes and times, but a lost link is a real failure. */
function rethrowLost(error: unknown): void {
  if (isRecoverableTransferError(error)) throw error;
}

/**
 * For a file the login may write but not replace. The host collects the whole
 * content first and keeps the old one until the new one is in.
 */
async function writeInPlace(
  reconnect: TransferReconnectContext,
  { sourceSftp, destSession }: TransferSides,
  sourcePath: string,
  destPath: string,
): Promise<void> {
  const { transferId, userId } = reconnect;
  const flow = speedLimits.flow(userId, transferId);
  const source = await createFileReadStream(sourceSftp, sourcePath);
  activeXferControls.set(transferId, {
    abort: (error) => source.destroy(error),
    closeResources: async () => {},
  });
  try {
    const staged = await stageSave(
      destSession,
      destPath,
      flow.through(source),
      {
        sudo: false,
        overwrite: true,
      },
    );
    try {
      throwIfCancelled(transferId);
      await staged.commit();
    } catch (error) {
      staged.drop();
      throw error;
    }
  } catch (error) {
    throwIfCancelled(transferId);
    if (!(error instanceof NoSaveShellError)) throw error;
    throw new ItemError(`This host can't replace ${destPath} safely`, {
      cause: error,
    });
  } finally {
    source.destroy();
    flow.close();
    activeXferControls.delete(transferId);
  }
  await verifyTransferredFile(reconnect, sourcePath, destPath);
}

/** Makes a folder, or uses the one that is there. */
export async function copyFolder(
  transferId: string,
  { destSftp }: TransferSides,
  { destPath, root, mode }: TransferEntry,
): Promise<void> {
  const there = await lstatOrNull(destSftp, destPath);
  if (!there) {
    await promisifySftpMkdir(destSftp, destPath, 0o700 | (mode & 0o777));
    madeBy(transferId).folders.add(destPath);
    return;
  }
  // Following a link inside the copy could write anywhere on that host.
  const folder =
    there.isDirectory() ||
    (root &&
      there.isSymbolicLink() &&
      (await promisifySftpStat(destSftp, destPath)).isDirectory());
  if (!folder)
    throw new ItemError(`There is a file with this name: ${destPath}`);
}

/** Writes the same link. Where it points is not changed. */
export async function copyLink(
  transferId: string,
  { sourceSftp, destSftp }: TransferSides,
  { sourcePath, destPath }: TransferEntry,
): Promise<void> {
  const calls = linkCalls(destSftp);
  const target = await linkCalls(sourceSftp).readlink(sourcePath);
  const there = await lstatOrNull(destSftp, destPath);
  try {
    if (!there) {
      await sftpLink(calls, target, destPath);
      madeBy(transferId).items.add(destPath);
    } else if (there.isDirectory()) {
      throw new ItemError(`There is a folder with this name: ${destPath}`);
    } else if (
      !there.isSymbolicLink() ||
      (await calls.readlink(destPath)) !== target
    ) {
      await replaceLink(destSftp, target, destPath);
    }
  } catch (error) {
    if (isRecoverableTransferError(error) || error instanceof ItemError)
      throw error;
    throw new ItemError(`Could not make the link ${destPath}`, {
      cause: error,
    });
  }
}

/** Gives new folders their mode and time, once nothing goes into them. */
export async function finishFolders(
  transferId: string,
  { destSftp }: TransferSides,
  entries: TransferEntry[],
): Promise<void> {
  const { folders } = madeBy(transferId);
  for (const { kind, destPath, mode, mtime } of [...entries].reverse()) {
    if (kind !== "folder" || !folders.has(destPath)) continue;
    await promisifySftpChmod(destSftp, destPath, mode).catch(rethrowLost);
    await new Promise<void>((resolve) =>
      destSftp.utimes(destPath, mtime, mtime, () => resolve()),
    );
  }
}

/** Refuses a move of something onto itself before anything is written. */
export async function assertNotOntoItself(
  sides: TransferSides,
  sourcePath: string,
  destPath: string,
): Promise<void> {
  if (!(await lstatOrNull(sides.destSftp, destPath))) return;
  const [here, there] = await Promise.all([
    promisifySftpLstat(sides.sourceSftp, sourcePath),
    promisifySftpLstat(sides.destSftp, destPath),
  ]);
  if (!here.isDirectory() || !there.isDirectory()) return;
  // Files check themselves; a folder gets a probe inside it.
  const id = randomUUID();
  const probe = `.${id}.termix-part`;
  try {
    await promisifySftpMkdir(sides.destSftp, `${destPath}/${probe}`, 0o700);
  } catch {
    // Nothing can be written there, so the copy fails by itself.
    return;
  }
  try {
    if (await lstatOrNull(sides.sourceSftp, `${sourcePath}/${probe}`))
      throw new SameFileError(sourcePath);
  } finally {
    await new Promise<void>((resolve) =>
      sides.destSftp.rmdir(`${destPath}/${probe}`, () => resolve()),
    );
  }
}
