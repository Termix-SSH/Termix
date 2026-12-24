import { createHash } from "node:crypto";
import { TransferStalledError } from "./transfer-errors.js";

type SFTPWrapper = import("ssh2").SFTPWrapper;

const STALL_MS = 45_000;

/** The copy is not the same as the source. */
export class IntegrityError extends Error {}

interface TransferIntegrityResult {
  algorithm: "sha256";
  digest: string;
}

async function hashSftpFile(
  sftp: SFTPWrapper,
  path: string,
  shouldAbort: () => boolean = () => false,
  createAbortError: () => Error = () => new Error("Transfer cancelled"),
): Promise<string> {
  const stream = sftp.createReadStream(path);
  const hash = createHash("sha256");
  const stalled = setTimeout(
    () => stream.destroy(new TransferStalledError()),
    STALL_MS,
  );

  try {
    for await (const chunk of stream) {
      if (shouldAbort()) {
        const error = createAbortError();
        stream.destroy(error);
        throw error;
      }
      hash.update(chunk);
      stalled.refresh();
    }
  } finally {
    clearTimeout(stalled);
    // Closing the handle can fail once the session ends; the hash is done by then.
    stream.on("error", () => {});
    stream.destroy();
  }

  if (shouldAbort()) throw createAbortError();
  return hash.digest("hex");
}

export async function verifySftpFileIntegrity(
  sourceSftp: SFTPWrapper,
  destSftp: SFTPWrapper,
  sourcePath: string,
  destPath: string,
  shouldAbort: () => boolean = () => false,
  createAbortError: () => Error = () => new Error("Transfer cancelled"),
): Promise<TransferIntegrityResult> {
  const [sourceDigest, destDigest] = await Promise.all([
    hashSftpFile(sourceSftp, sourcePath, shouldAbort, createAbortError),
    hashSftpFile(destSftp, destPath, shouldAbort, createAbortError),
  ]);

  if (sourceDigest !== destDigest) {
    throw new IntegrityError(`SHA-256 verification failed for ${sourcePath}`);
  }

  return { algorithm: "sha256", digest: sourceDigest };
}
