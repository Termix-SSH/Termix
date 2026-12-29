import { randomBytes } from "node:crypto";
import type { SFTPWrapper, Stats } from "ssh2";
import {
  promisifySftpChmod,
  promisifySftpClose,
  promisifySftpFstat,
  promisifySftpOpen,
  promisifySftpReaddir,
  promisifySftpRename,
  promisifySftpUnlink,
  SFTP_OPEN_CREATE,
  SFTP_OPEN_EXCLUSIVE,
} from "./sftp-promisify.js";
import { cleanUp } from "./leftovers.js";
import { getSessionSftp, type SSHSession } from "./session.js";
import { assertNoLinksBelow, UploadGuardError } from "./upload-guard.js";

/**
 * Uploads that must never leave a half written file under its real name go
 * into a part file next to it, which takes the name once every byte is there.
 */

const PART_SUFFIX = ".termix-part";
const OPEN_READ_WRITE = 0x00000001 | 0x00000002;

/** The target got a file of that name that may not be replaced. */
export class NameTakenError extends Error {}
/** A part file can't stand in for the target here; write it in one go. */
export class NoPartError extends Error {}

export function isPartName(name: string): boolean {
  return name.startsWith(".") && name.endsWith(PART_SUFFIX);
}

/** Most file systems allow 255 bytes per name, so long names are cut. */
function partPathFor(target: string, id?: string): string {
  const cut = target.lastIndexOf("/") + 1;
  if (id) return `${target.slice(0, cut)}.${id}${PART_SUFFIX}`;
  let name = target.slice(cut);
  while (Buffer.byteLength(name) > 200) name = [...name].slice(0, -1).join("");
  return `${target.slice(0, cut)}.${name}.${randomBytes(6).toString("hex")}${PART_SUFFIX}`;
}

/** Looks at a link itself. Null when nothing is there. */
export const lstatOrNull = (sftp: SFTPWrapper, path: string) =>
  new Promise<Stats | null>((resolve, reject) =>
    sftp.lstat(path, (error, stats) => {
      const code = (error as { code?: unknown } | undefined)?.code;
      if (!error) resolve(stats);
      else if (code === 2 || code === "ENOENT") resolve(null);
      else reject(error);
    }),
  );

export interface PartTarget {
  /** The part file, or null when a new one must be made. */
  part: string;
  /** Where it goes in the end, behind any link. */
  target: string;
}

/**
 * Makes an empty part file for a target. Throws NoPartError when taking the
 * target's place would change its owner or needs rights the login lacks.
 */
export async function createPart(
  sftp: SFTPWrapper,
  requested: string,
  options: {
    overwrite: boolean;
    uploadRoot?: string;
    /** Goes on with the part of this id, or makes it with this mode. */
    resume?: { id: string; mode: number };
  },
): Promise<PartTarget & { replaces: boolean }> {
  const { resume } = options;
  if (options.uploadRoot)
    await assertNoLinksBelow(sftp, options.uploadRoot, requested, "file");
  let target = requested;
  let existing = await lstatOrNull(sftp, target);
  if (existing && !options.overwrite) throw new NameTakenError();
  if (existing?.isSymbolicLink()) {
    // The link stays and the file behind it is replaced, like a plain write.
    target = await new Promise<string>((resolve, reject) =>
      sftp.realpath(requested, (error, real) =>
        error ? reject(new NoPartError()) : resolve(real),
      ),
    );
    existing = await lstatOrNull(sftp, target);
  }
  if (existing && !existing.isFile()) throw new NoPartError();

  if (existing) {
    // Rename needs no rights on the file itself, so ask for them here.
    const handle = await promisifySftpOpen(
      sftp,
      target,
      OPEN_READ_WRITE,
      0o600,
    ).catch(() => {
      throw new NoPartError();
    });
    await promisifySftpClose(sftp, handle).catch(() => {});
  }

  const part = partPathFor(target, resume?.id);
  const handle = await promisifySftpOpen(
    sftp,
    part,
    resume ? SFTP_OPEN_CREATE : SFTP_OPEN_CREATE | SFTP_OPEN_EXCLUSIVE,
    existing ? existing.mode & 0o600 : (resume?.mode ?? 0o666),
  ).catch((error) => {
    // No room to make a file here, though writing over one may still work.
    if (existing) throw new NoPartError();
    throw error;
  });
  try {
    if (existing) {
      const made = await promisifySftpFstat(sftp, handle);
      if (made.uid !== existing.uid || made.gid !== existing.gid) {
        await new Promise<void>((resolve, reject) =>
          sftp.fchown(handle, existing.uid, existing.gid, (error) =>
            error ? reject(error) : resolve(),
          ),
        );
      }
      if ((made.mode & 0o7777) !== (existing.mode & 0o7777))
        await promisifySftpChmod(sftp, part, existing.mode & 0o7777);
    }
  } catch {
    await promisifySftpClose(sftp, handle).catch(() => {});
    await promisifySftpUnlink(sftp, part).catch(() => {});
    throw new NoPartError();
  }
  await promisifySftpClose(sftp, handle).catch(() => {});
  return { part, target, replaces: existing !== null };
}

/** Removes a part file, later when the connection is gone. */
export const dropPart = (session: SSHSession, part: string): Promise<void> =>
  cleanUp(session, async (open) => {
    const sftp = await getSessionSftp(open);
    if ((await partSize(sftp, part)) !== null)
      await promisifySftpUnlink(sftp, part);
  });

/** The size of a part file that is still a plain file, or null. */
export async function partSize(
  sftp: SFTPWrapper,
  part: string,
): Promise<number | null> {
  const stats = await lstatOrNull(sftp, part);
  return stats?.isFile() ? stats.size : null;
}

const replace = (sftp: SFTPWrapper, from: string, to: string) =>
  new Promise<void>((resolve, reject) => {
    try {
      sftp.ext_openssh_rename(from, to, (error) =>
        error ? reject(error) : resolve(),
      );
    } catch (error) {
      reject(error as Error);
    }
  });

/**
 * Renames to a name that is still free. Not every server refuses to replace
 * what is there, so this looks first.
 */
export async function renameToFree(
  sftp: SFTPWrapper,
  from: string,
  to: string,
): Promise<void> {
  if (await lstatOrNull(sftp, to)) {
    // Another case of the same name is the item itself on some disks.
    if (from === to || from.toLowerCase() !== to.toLowerCase())
      throw new NameTakenError("A file with this name exists");
    const cut = to.lastIndexOf("/") + 1;
    const entries = await promisifySftpReaddir(sftp, to.slice(0, cut) || ".");
    if (entries.some((entry) => entry.filename === to.slice(cut)))
      throw new NameTakenError("A file with this name exists");
  }
  await promisifySftpRename(sftp, from, to);
}

/** Gives a complete part file its real name, with the right mode and time. */
export async function placePart(
  sftp: SFTPWrapper,
  { part, target }: PartTarget,
  options: {
    overwrite: boolean;
    uploadRoot?: string;
    /** Milliseconds since 1970. */
    modified?: number;
  },
): Promise<void> {
  if (options.uploadRoot)
    await assertNoLinksBelow(sftp, options.uploadRoot, target, "file");
  const existing = await lstatOrNull(sftp, target);
  if (existing && !options.overwrite) throw new NameTakenError();
  if (existing && !existing.isFile())
    throw new UploadGuardError(`File and folder name conflict at: ${target}`);
  if (existing) {
    // Writing or a new owner can clear bits set when the part was made.
    const mode = existing.mode & 0o7777;
    const now = await lstatOrNull(sftp, part);
    if (now && (now.mode & 0o7777) !== mode)
      await promisifySftpChmod(sftp, part, mode).catch(() => {});
  }
  await setModified(sftp, part, options.modified);
  if (!existing) {
    try {
      await promisifySftpRename(sftp, part, target);
      return;
    } catch (error) {
      // Someone made that name while this ran.
      if (!(await lstatOrNull(sftp, target).catch(() => null))) throw error;
      if (!options.overwrite) throw new NameTakenError();
    }
  }
  await replaceFile(sftp, part, target);
}

/** Renames over a file. It is never gone without the new one in its place. */
export async function replaceFile(
  sftp: SFTPWrapper,
  from: string,
  target: string,
): Promise<void> {
  try {
    return await replace(sftp, from, target);
  } catch {
    // Servers without the one step rename: the old file steps aside first.
  }
  const aside = partPathFor(target);
  await promisifySftpRename(sftp, target, aside);
  try {
    await promisifySftpRename(sftp, from, target);
  } catch (error) {
    await promisifySftpRename(sftp, aside, target);
    throw error;
  }
  await promisifySftpUnlink(sftp, aside).catch(() => {});
}

/** Not every server lets a login set the time, so a refusal is fine. */
export function setModified(
  sftp: SFTPWrapper,
  path: string,
  modified: number | undefined,
): Promise<void> {
  if (!modified || !Number.isFinite(modified) || modified < 0)
    return Promise.resolve();
  const seconds = Math.floor(modified / 1000);
  // SFTP keeps times in 32 bits.
  if (seconds > 0xffffffff) return Promise.resolve();
  return new Promise((resolve) =>
    sftp.utimes(path, Math.floor(Date.now() / 1000), seconds, () => resolve()),
  );
}
