import { withTimeout } from "../../../utils/with-timeout.js";
import {
  storeViaSftpUnlocked,
  removeRemoteEntry,
  toShellPath,
  withFileStorageLock,
  TerminalImageStorageError,
  type ImageSftpClient,
  type ImageSftpEntry,
  type RemoteStoreOptions,
  type RemoteUploadLayout,
  type StoredTerminalImage,
} from "./image-storage.js";
import { sanitizeUploadFilename } from "./image-utils.js";

// Remote directory for uploaded files that are not images. Each file gets a
// folder named by a random id, so it keeps its own (sanitised) name.
export const REMOTE_FILE_DIR = "/tmp/termix-files";

const REMOTE_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRemoteDirectory(entry: ImageSftpEntry): boolean {
  return (
    typeof entry.attrs?.mode === "number" &&
    (entry.attrs.mode & 0o170000) === 0o040000
  );
}

function readRemoteDir(
  sftp: ImageSftpClient,
  dir: string,
): Promise<ImageSftpEntry[]> {
  return new Promise((resolve, reject) => {
    sftp.readdir!(dir, (error, entries) =>
      error ? reject(error) : resolve(entries),
    );
  });
}

/** Delete an upload folder: the files in it, then the folder. */
async function removeRemoteFileFolder(
  sftp: ImageSftpClient,
  folder: string,
): Promise<void> {
  const entries = sftp.readdir
    ? await withTimeout(
        readRemoteDir(sftp, folder),
        3_000,
        "SFTP cleanup operation timed out",
      ).catch(() => [])
    : [];
  await Promise.all(
    entries
      .filter((entry) => !isRemoteDirectory(entry))
      .map((entry) =>
        removeRemoteEntry(sftp, "unlink", `${folder}/${entry.filename}`),
      ),
  );
  await removeRemoteEntry(sftp, "rmdir", folder);
}

async function cleanupExpiredRemoteFiles(
  sftp: ImageSftpClient,
  remoteDir: string,
  ttlMs: number | undefined,
  nowMs = Date.now(),
): Promise<void> {
  if (!ttlMs || ttlMs <= 0 || !sftp.readdir || !sftp.unlink || !sftp.rmdir)
    return;
  const entries = await readRemoteDir(sftp, remoteDir).catch(() => []);
  const cutoffSeconds = (nowMs - ttlMs) / 1000;
  await Promise.all(
    entries
      .filter(
        (entry) =>
          REMOTE_UUID_PATTERN.test(entry.filename) &&
          isRemoteDirectory(entry) &&
          typeof entry.attrs?.mtime === "number" &&
          entry.attrs.mtime < cutoffSeconds,
      )
      .map((entry) =>
        removeRemoteFileFolder(sftp, `${remoteDir}/${entry.filename}`),
      ),
  );
}

async function enforceRemoteFileLimits(
  sftp: ImageSftpClient,
  remoteDir: string,
  fileBytes: number,
  maxCount: number,
  maxBytes: number,
): Promise<void> {
  const unavailable = (cause?: unknown) =>
    new TerminalImageStorageError(
      "IMAGE_REMOTE_QUOTA_UNAVAILABLE",
      "Remote file storage limits cannot be verified",
      cause,
    );
  if (!sftp.readdir) throw unavailable();
  let folderBytes: number[];
  try {
    const folders = (await readRemoteDir(sftp, remoteDir)).filter((entry) => {
      if (!REMOTE_UUID_PATTERN.test(entry.filename)) return false;
      if (typeof entry.attrs?.mode !== "number") throw unavailable();
      return isRemoteDirectory(entry);
    });
    folderBytes = await Promise.all(
      folders.map(async (folder) =>
        (await readRemoteDir(sftp, `${remoteDir}/${folder.filename}`))
          .filter((entry) => !isRemoteDirectory(entry))
          .reduce((sum, entry) => {
            if (typeof entry.attrs?.size !== "number") throw unavailable();
            return sum + entry.attrs.size;
          }, 0),
      ),
    );
  } catch (error) {
    throw error instanceof TerminalImageStorageError
      ? error
      : unavailable(error);
  }
  const totalBytes = folderBytes.reduce((sum, bytes) => sum + bytes, 0);
  if (folderBytes.length >= maxCount || totalBytes + fileBytes > maxBytes) {
    throw new TerminalImageStorageError(
      "IMAGE_STORAGE_LIMIT_REACHED",
      "File storage limit reached",
    );
  }
}

function remoteFileLayout(filename: string): RemoteUploadLayout {
  return {
    dirName: "termix-files",
    entryPath: (id) => `${id}/${filename}`,
    cleanupExpired: cleanupExpiredRemoteFiles,
    enforceLimits: enforceRemoteFileLimits,
    // A new folder, never an existing one: mkdir must succeed.
    prepareEntry: (sftp, remoteDir, id) =>
      new Promise<void>((resolve, reject) => {
        sftp.mkdir(`${remoteDir}/${id}`, { mode: 0o700 }, (error) =>
          error ? reject(error) : resolve(),
        );
      }),
    removeEntry: async (sftp, remoteDir, id) => {
      await removeRemoteEntry(sftp, "unlink", `${remoteDir}/${id}/${filename}`);
      await removeRemoteEntry(sftp, "rmdir", `${remoteDir}/${id}`);
    },
  };
}

/**
 * Time allowed for writing an uploaded file to the host: the image write
 * timeout plus a second per MiB, so a large file on a slow link still fits.
 */
export function remoteFileWriteTimeoutMs(bytes: number): number {
  return 10_000 + Math.ceil(bytes / 1_048_576) * 1_000;
}

/**
 * Store a file that is not an image on the terminal's host, at
 * `/tmp/termix-files/<random id>/<sanitised name>` (a dot folder in the home
 * on Windows), with the same folder checks, lock, expiry and limits as images.
 * The bytes are written as they are. There is no local mode for files.
 */
export function storeFileViaSftp(
  sftp: ImageSftpClient,
  file: Buffer,
  originalName: string,
  options: RemoteStoreOptions = {},
): Promise<StoredTerminalImage> {
  const filename = sanitizeUploadFilename(originalName);
  const writeTimeoutMs =
    options.writeTimeoutMs ?? remoteFileWriteTimeoutMs(file.length);
  return withFileStorageLock(() =>
    withTimeout(
      storeViaSftpUnlocked(sftp, file, remoteFileLayout(filename), {
        ...options,
        writeTimeoutMs,
      }).then(({ id, remotePath }) => ({
        id,
        filename,
        shellPath: toShellPath(remotePath),
        storage: "remote-sftp" as const,
      })),
      writeTimeoutMs + 10_000,
      "SFTP file operation timed out",
    ),
  );
}
