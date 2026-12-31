import type { SFTPWrapper } from "ssh2";
import { shellQuote } from "../../../types/shell-quote.js";
import { createDownloadStream } from "./download-stream.js";
import type { ByteSource } from "./hex.js";
import {
  execBuffer,
  execWithSudoBuffer,
  getSessionSftp,
  type SSHSession,
} from "./session.js";
import {
  promisifySftpClose,
  promisifySftpOpen,
  promisifySftpStat,
  SFTP_OPEN_READ,
} from "./sftp-promisify.js";

/** Why a file can't be read, for the route to answer with. */
export class HexError extends Error {
  constructor(readonly status: 400 | 403 | 404) {
    super(
      status === 404
        ? "File not found"
        : status === 403
          ? "Permission denied"
          : "Path is not a regular file",
    );
  }
}

async function sftpRead(
  sftp: SFTPWrapper,
  path: string,
  start: number,
  length: number,
): Promise<Buffer> {
  const handle = await promisifySftpOpen(sftp, path, SFTP_OPEN_READ, 0o666);
  try {
    const buffer = Buffer.alloc(length);
    let offset = 0;
    while (offset < length) {
      const read = await new Promise<number>((resolve, reject) => {
        sftp.read(
          handle,
          buffer,
          offset,
          length - offset,
          start + offset,
          (error, bytes) => {
            // The end of the file.
            if ((error as { code?: number } | undefined)?.code === 1) {
              return resolve(0);
            }
            return error ? reject(error) : resolve(bytes);
          },
        );
      });
      if (!read) break;
      offset += read;
    }
    return buffer.subarray(0, offset);
  } finally {
    await promisifySftpClose(sftp, handle).catch(() => {});
  }
}

const PROBE = `sh -c 'test -f "$0" || exit 3; test -r "$0" || exit 4; stat -c%s -- "$0" 2>/dev/null || wc -c < "$0"'`;
const READ = `sh -c 'tail -c +"$1" -- "$0" | head -c "$2"'`;

/** For hosts without SFTP and for files only root can read. */
async function shellSource(
  session: SSHSession,
  path: string,
): Promise<ByteSource> {
  const file = shellQuote(path);
  let sudo = false;
  const run = (command: string) =>
    sudo
      ? execWithSudoBuffer(session, command, session.sudoPassword!)
      : execBuffer(session, command);

  let probe = await run(`${PROBE} ${file}`);
  if (probe.code !== 0 && session.sudoPassword) {
    sudo = true;
    probe = await run(`${PROBE} ${file}`);
  }
  const size = Number(probe.stdout.toString("utf8").trim());
  if (probe.code !== 0 || !Number.isSafeInteger(size)) {
    throw new HexError(probe.code === 4 ? 403 : 404);
  }
  return {
    size,
    read: async (start, length) => {
      const result = await run(`${READ} ${file} ${start + 1} ${length}`);
      if (result.code !== 0) throw new HexError(403);
      return result.stdout;
    },
  };
}

/** A file on an SSH host, read in parts. */
export async function hostByteSource(
  session: SSHSession,
  path: string,
): Promise<ByteSource> {
  if (!session.scpLegacy) {
    try {
      const sftp = await getSessionSftp(session);
      const stats = await promisifySftpStat(sftp, path);
      if (!stats.isFile()) throw new HexError(400);
      // Fails here, not in the middle of a read, when the file is not ours.
      await sftpRead(sftp, path, 0, 1);
      return {
        size: stats.size,
        read: (start, length) => sftpRead(sftp, path, start, length),
        stream: (start) => createDownloadStream(sftp, path, stats.size, start),
      };
    } catch (error) {
      if (error instanceof HexError) throw error;
      if ((error as { code?: number }).code === 2) throw new HexError(404);
      // Sudo and shell only hosts use the commands below.
    }
  }
  return shellSource(session, path);
}
