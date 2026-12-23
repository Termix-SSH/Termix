import { randomUUID } from "node:crypto";
import { execWithSudo, getSessionSftp, type SSHSession } from "./session.js";

import { shellQuote } from "../../../types/shell-quote.js";

/**
 * The editor sends text. Binary callers say so with encoding "base64";
 * guessing breaks text that happens to be valid base64.
 */
/**
 * Puts a file's mode back after a save. Writing over a file keeps its mode,
 * so usually there is nothing to do, and a chmod would fail for a file the
 * user may write but does not own.
 */
export function restoreModeIfChanged(
  sftp: Pick<import("ssh2").SFTPWrapper, "stat" | "chmod">,
  filePath: string,
  mode: number,
  done: (error?: Error | null) => void,
): void {
  sftp.stat(filePath, (statErr, stats) => {
    if (!statErr && stats && (stats.mode & 0o7777) === mode) {
      done();
      return;
    }
    sftp.chmod(filePath, mode, (chmodErr) => done(chmodErr));
  });
}

export function decodeWriteContent(
  content: unknown,
  encoding?: unknown,
): Buffer {
  if (Buffer.isBuffer(content)) return content;
  if (typeof content === "string") {
    return Buffer.from(content, encoding === "base64" ? "base64" : "utf8");
  }
  return Buffer.from(content as ArrayLike<number>);
}

/** Above this a sudo save goes through a temp file; argv caps out near 128 KB. */
export const SUDO_INLINE_MAX_BYTES = 64 * 1024;

/**
 * Saves a file the user cannot write by uploading it to a private temp file
 * and copying it over the target with sudo. cat into the existing file keeps
 * its owner and mode. The temp file is always removed.
 */
export async function sudoWriteViaTempFile(
  session: SSHSession,
  content: Buffer,
  targetPath: string,
  sudoPassword: string,
): Promise<boolean> {
  const sftp = await getSessionSftp(session);
  const tempPath = `/tmp/termix-save-${randomUUID()}`;
  await new Promise<void>((resolve, reject) =>
    sftp.writeFile(tempPath, content, { mode: 0o600, flag: "wx" }, (err) =>
      err ? reject(err) : resolve(),
    ),
  );
  try {
    const script = `cat ${shellQuote(tempPath)} > ${shellQuote(targetPath)} && echo SUCCESS`;
    const result = await execWithSudo(
      session,
      `sh -c ${shellQuote(script)}`,
      sudoPassword,
    );
    return result.code === 0 && result.stdout.includes("SUCCESS");
  } finally {
    await new Promise<void>((resolve) =>
      sftp.unlink(tempPath, () => resolve()),
    );
  }
}
