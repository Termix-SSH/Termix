/**
 * Making a symbolic link over SFTP. Servers disagree on the order of the two
 * paths, and ssh2 only knows which way OpenSSH and Dropbear want them, so the
 * link is read back and made the other way round when it came out wrong.
 */

export interface LinkCalls {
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
