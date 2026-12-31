/**
 * Making a symbolic link over SFTP. Servers disagree on the order of the two
 * paths, and ssh2 only knows which way OpenSSH and Dropbear want them, so the
 * link is read back and made the other way round when it came out wrong.
 */

import { randomBytes } from "node:crypto";
import type { SFTPWrapper, Stats } from "ssh2";
import { call } from "./sftp-promisify.js";
import { replaceFile } from "./upload-parts.js";

interface LinkCalls {
  symlink(target: string, link: string): Promise<void>;
  readlink(path: string): Promise<string>;
  exists(path: string): Promise<boolean>;
  unlink(path: string): Promise<void>;
}

export async function sftpLink(
  sftp: LinkCalls,
  target: string,
  link: string,
): Promise<void> {
  // A swapped server writes at `target`. Only what appears there now is ours.
  const taken = await sftp.exists(target);
  const made = () =>
    sftp.readlink(link).then(
      (value) => value === target,
      () => false,
    );
  const removeSwapped = async () => {
    if (taken) return;
    const value = await sftp.readlink(target).catch(() => null);
    if (value === link) await sftp.unlink(target).catch(() => {});
  };

  let failure: unknown;
  for (const [first, second] of [
    [target, link],
    [link, target],
  ]) {
    await sftp.symlink(first, second).catch((error: unknown) => {
      failure ??= error;
    });
    if (await made()) return;
    await removeSwapped();
  }
  throw failure ?? new Error("Could not write the link");
}

export const linkCalls = (sftp: SFTPWrapper): LinkCalls => ({
  symlink: (target, link) =>
    call<void>((done) => sftp.symlink(target, link, done)),
  readlink: (link) => call<string>((done) => sftp.readlink(link, done)),
  exists: (file) =>
    call<Stats>((done) => sftp.lstat(file, done)).then(
      () => true,
      () => false,
    ),
  unlink: (file) => call<void>((done) => sftp.unlink(file, done)),
});

/** Swaps a link or file for a link, in one step where the server can. */
export async function replaceLink(
  sftp: SFTPWrapper,
  target: string,
  link: string,
): Promise<void> {
  const temp = `${link}.termix-${randomBytes(6).toString("hex")}`;
  await sftpLink(linkCalls(sftp), target, temp);
  try {
    await replaceFile(sftp, temp, link);
  } catch (error) {
    await call<void>((done) => sftp.unlink(temp, done)).catch(() => {});
    throw error;
  }
}
