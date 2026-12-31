import {
  buildPathFromSegments,
  normalizeSftpPath,
  splitPathSegments,
} from "./transfer-paths.js";
import { isRootOnlyPath } from "./transfer-host-utils.js";
import {
  promisifySftpChmod,
  promisifySftpMkdir,
  promisifySftpReaddir,
  promisifySftpRmdir,
  promisifySftpStat,
  promisifySftpUnlink,
} from "./sftp-promisify.js";

type SFTPWrapper = import("ssh2").SFTPWrapper;

export async function ensureDirectoryTreeSftp(
  sftp: SFTPWrapper,
  dirPath: string,
  created: Set<string> = new Set(),
  onMade?: (path: string) => void,
): Promise<void> {
  const normalized = normalizeSftpPath(dirPath);
  if (!normalized || isRootOnlyPath(normalized)) return;

  const { root, segments } = splitPathSegments(normalized);
  if (segments.length === 0) return;

  for (let i = 0; i < segments.length; i++) {
    const current = buildPathFromSegments(root, segments, i + 1);
    if (created.has(current)) continue;

    try {
      await promisifySftpMkdir(sftp, current, 0o755);
      onMade?.(current);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") {
        try {
          const stats = await promisifySftpStat(sftp, current);
          if (!stats.isDirectory()) throw err;
        } catch {
          throw err;
        }
      }
    }
    created.add(current);
  }
}

/** What is in a folder. A name that is not one name is refused. */
export async function listFolder(
  sftp: SFTPWrapper,
  path: string,
): Promise<Array<{ filename: string; attrs: import("ssh2").Stats }>> {
  const entries = await promisifySftpReaddir(sftp, path);
  const listed = entries.filter(
    ({ filename }) => filename !== "." && filename !== "..",
  );
  if (listed.some(({ filename }) => !filename || filename.includes("/")))
    throw new Error(`The host sent a name that can't be used in ${path}`);
  return listed;
}

export async function deletePathSftp(
  sftp: SFTPWrapper,
  path: string,
): Promise<void> {
  let stats: import("ssh2").Stats;
  try {
    stats = await new Promise<import("ssh2").Stats>((resolve, reject) => {
      sftp.lstat(path, (err, result) => (err ? reject(err) : resolve(result)));
    });
  } catch (error) {
    if ((error as { code?: unknown }).code === 2) return;
    throw error;
  }

  if (stats.isDirectory()) {
    // A copied read only folder has to be opened up before it can be emptied.
    if ((stats.mode & 0o700) !== 0o700)
      await promisifySftpChmod(sftp, path, 0o700).catch(() => {});
    for (const { filename } of await listFolder(sftp, path))
      await deletePathSftp(sftp, `${path}/${filename}`);
    await promisifySftpRmdir(sftp, path);
    return;
  }

  await promisifySftpUnlink(sftp, path);
}
