import type { Transform } from "node:stream";
import type { SFTPWrapper } from "ssh2";
import {
  NoSaveShellError,
  SaveRefusedError,
  stageSave,
  type StagedSave,
} from "./save-file.js";
import {
  getLiveSessionSftp,
  isSftpUnavailable,
  type SSHSession,
} from "./session.js";
import { pipelineWriteToSftp } from "./sftp-pipelined-write.js";
import {
  promisifySftpClose,
  promisifySftpOpen,
  promisifySftpStat,
  promisifySftpUnlink,
} from "./sftp-promisify.js";
import { canRetryWithSudo } from "./sudo-write-stream.js";
import { assertNoLinksBelow, buildLinkGuardCommand } from "./upload-guard.js";
import {
  createPart,
  NameTakenError,
  NoPartError,
  placePart,
  setModified,
} from "./upload-parts.js";

/** The browser went away, so nobody waits for an answer. */
export class UploadStoppedError extends Error {}

export interface StreamUpload {
  session: SSHSession;
  body: Transform;
  path: string;
  overwrite: boolean;
  /** When set, nothing below this folder may be a link. */
  uploadRoot?: string;
  /** Always go through a temporary name, also for a new file. */
  atomic: boolean;
  /** Milliseconds since 1970. */
  modified?: number;
  signal: AbortSignal;
}

const noSftpServer = (error: unknown) =>
  isSftpUnavailable(error) ||
  /Received exit code 127 while establishing SFTP session/i.test(
    (error as Error).message,
  );

/**
 * Writes a stream to a file on the host. A file that is already there stays
 * as it was until every byte has arrived.
 */
export async function uploadStream(upload: StreamUpload): Promise<void> {
  const { session, body, signal } = upload;
  // Session cleanup leaves a session with work on it alone.
  session.activeOperations++;
  try {
    await write(upload);
  } catch (error) {
    throw signal.aborted ? new UploadStoppedError() : error;
  } finally {
    session.activeOperations--;
    body.destroy();
  }
}

/** Not for folder sync, which needs the login's rights to set the time. */
const mayUseSudo = ({ session, atomic }: StreamUpload, error: unknown) =>
  !atomic && canRetryWithSudo(session, error);

const stopIfGone = (signal: AbortSignal) => {
  if (signal.aborted) throw new UploadStoppedError();
};

async function write(upload: StreamUpload): Promise<void> {
  const { session, path, uploadRoot, signal } = upload;
  if (session.scpLegacy) return writeOverShell(upload, false);
  let sftp: SFTPWrapper;
  try {
    sftp = await getLiveSessionSftp(session);
  } catch (error) {
    if (noSftpServer(error)) return writeOverShell(upload, false);
    throw error;
  }
  stopIfGone(signal);
  try {
    if (uploadRoot) await assertNoLinksBelow(sftp, uploadRoot, path, "file");
    stopIfGone(signal);
    if (!upload.atomic && (await writeNewFile(sftp, upload))) return;
    await writeOverPart(sftp, upload);
  } catch (error) {
    // Only a refusal before the first byte leaves the body to send again.
    const unread = !upload.body.readableDidRead;
    if (unread && !signal.aborted && mayUseSudo(upload, error))
      return writeOverShell(upload, true);
    throw error;
  }
}

/** Writes straight to a name that is still free. False when it is taken. */
async function writeNewFile(
  sftp: SFTPWrapper,
  { path, body, overwrite, modified, signal }: StreamUpload,
): Promise<boolean> {
  const sent = pipelineWriteToSftp(sftp, path, body, {
    flags: "wx",
    keepSource: true,
  });
  try {
    await untilStopped(sent, signal);
  } catch (error) {
    // Asked first: its answer comes after the one to an open still on the way.
    const taken = await new Promise<boolean>((resolve) =>
      sftp.lstat(path, (missing) => resolve(!missing)),
    );
    if (sent.hasOpened()) {
      await promisifySftpUnlink(sftp, path).catch(() => {});
      throw error;
    }
    stopIfGone(signal);
    if (!taken) throw error;
    if (!overwrite) throw new NameTakenError();
    return false;
  }
  await setModified(sftp, path, modified);
  return true;
}

async function untilStopped(
  sent: ReturnType<typeof pipelineWriteToSftp>,
  signal: AbortSignal,
): Promise<void> {
  const stop = () => sent.abort();
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  try {
    await sent.done;
    stopIfGone(signal);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

async function writeOverPart(
  sftp: SFTPWrapper,
  upload: StreamUpload,
): Promise<void> {
  const { path, body, overwrite, uploadRoot, modified, signal } = upload;
  let place;
  try {
    place = await createPart(sftp, path, { overwrite, uploadRoot });
  } catch (error) {
    if (!(error instanceof NoPartError)) throw error;
    const stats = await promisifySftpStat(sftp, path).catch(() => null);
    if (stats && !stats.isFile())
      throw new SaveRefusedError(`${path} is not a file`);
    // Writing into the file may still be allowed where replacing it is not.
    const denied = await promisifySftpOpen(sftp, path, 3, 0o600).then(
      (handle) => promisifySftpClose(sftp, handle).then(() => null),
      (refusal: unknown) => refusal,
    );
    if (denied && mayUseSudo(upload, denied))
      return writeOverShell(upload, true);
    if (denied) throw denied;
    await writeOverShell(upload, false);
    return setModified(sftp, path, modified);
  }
  try {
    stopIfGone(signal);
    await untilStopped(
      pipelineWriteToSftp(sftp, place.part, body, { flags: "w" }),
      signal,
    );
    await placePart(sftp, place, { overwrite, uploadRoot, modified });
  } catch (error) {
    await promisifySftpUnlink(sftp, place.part).catch(() => {});
    throw error;
  }
}

/** For hosts without SFTP, and for files only root may write. */
async function writeOverShell(
  { session, path, body, overwrite, uploadRoot, signal }: StreamUpload,
  sudo: boolean,
): Promise<void> {
  let stop = () => {};
  const onAbort = () => stop();
  signal.addEventListener("abort", onAbort, { once: true });
  let staged: StagedSave;
  try {
    staged = await stageSave(session, path, body, {
      sudo,
      overwrite,
      guard: uploadRoot
        ? buildLinkGuardCommand(uploadRoot, path, "file")
        : undefined,
      onStream: (stream) => {
        stop = () => stream.destroy();
        if (signal.aborted) stop();
      },
    });
  } catch (error) {
    if (error instanceof NoSaveShellError)
      throw new SaveRefusedError(
        "This host can't replace the file safely. Delete it first or use another name",
      );
    throw error;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
  if (signal.aborted) staged.drop();
  stopIfGone(signal);
  await staged.commit().catch((error) => {
    staged.drop();
    if (/File exists/.test((error as Error).message) && !overwrite)
      throw new NameTakenError();
    throw error;
  });
}
