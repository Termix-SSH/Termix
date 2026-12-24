import { randomUUID } from "node:crypto";
import type { SFTPWrapper } from "ssh2";
import { execWithSudo, getSessionSftp, type SSHSession } from "./session.js";
import { promisifySftpChmod, promisifySftpStat } from "./sftp-promisify.js";
import { runCommand, type CommandResult } from "./exec-collected.js";

import { shellQuote } from "../../../types/shell-quote.js";

/**
 * Puts a file's mode back after a save. Writing over a file keeps its mode,
 * so usually there is nothing to do, and a chmod would fail for a file the
 * user may write but does not own.
 */
export async function restoreModeIfChanged(
  sftp: SFTPWrapper,
  filePath: string,
  mode: number,
): Promise<void> {
  const stats = await promisifySftpStat(sftp, filePath).catch(() => null);
  if (!stats || (stats.mode & 0o7777) !== mode)
    await promisifySftpChmod(sftp, filePath, mode);
}

/**
 * The editor sends text. Binary callers say so with encoding "base64";
 * guessing breaks text that happens to be valid base64.
 */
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

/** Saves a file with sudo. False when sudo refused or could not write it. */
export async function sudoWrite(
  session: SSHSession,
  content: Buffer,
  filePath: string,
  sudoPassword: string,
): Promise<boolean> {
  if (content.length > SUDO_INLINE_MAX_BYTES)
    return sudoWriteViaTempFile(session, content, filePath, sudoPassword);
  // Single quoted as a whole so the outer shell expands nothing in the name.
  const script = `echo '${content.toString("base64")}' | base64 -d > ${shellQuote(filePath)} && echo SUCCESS`;
  const { stdout, code } = await execWithSudo(
    session,
    `sh -c ${shellQuote(script)}`,
    sudoPassword,
  );
  return code === 0 && stdout.includes("SUCCESS");
}

/** Writes a whole file over SFTP. */
export function writeOverSftp(
  sftp: SFTPWrapper,
  filePath: string,
  content: Buffer,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const stream = sftp.createWriteStream(filePath);
    stream.on("error", reject);
    stream.on("finish", resolve);
    stream.on("close", resolve);
    stream.write(content);
    stream.end();
  });
}

/**
 * Writes a whole file with the shell, for hosts where SFTP can't. The content
 * goes through stdin; a command line argument caps it at 128 KB.
 */
export async function writeOverShell(
  session: SSHSession,
  filePath: string,
  content: Buffer,
): Promise<CommandResult & { written: boolean }> {
  const result = await runCommand(
    session,
    `cat > ${shellQuote(filePath)} && echo "SUCCESS"`,
    { stdin: content },
  );
  return { ...result, written: result.stdout.includes("SUCCESS") };
}
