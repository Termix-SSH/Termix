/** A file's checksum, from the host's own tool or read over SFTP. */
import crypto from "node:crypto";
import type { SFTPWrapper } from "ssh2";
import { shellQuote } from "../../../types/shell-quote.js";
import { createFileReadStream } from "./download-stream.js";

export type Algorithm = "sha256" | "sha1" | "md5";

const LENGTHS: Record<Algorithm, number> = { sha256: 64, sha1: 40, md5: 32 };

export function isAlgorithm(value: unknown): value is Algorithm {
  return typeof value === "string" && Object.hasOwn(LENGTHS, value);
}

/**
 * Prints what the first tool found says, then END. The file arrives on stdin,
 * so its name never shows up in the output. NOTOOL when there is none.
 */
export function checksumWork(file: string, algorithm: Algorithm): string {
  const input = `< ${shellQuote(file)}`;
  const bits = algorithm === "sha256" ? "256" : "1";
  const perl =
    algorithm === "md5"
      ? ""
      : `elif command -v shasum >/dev/null 2>&1; then shasum -a ${bits} ${input}
`;
  return `if [ ! -r ${shellQuote(file)} ] || [ -d ${shellQuote(file)} ]; then printf 'DENIED\\n'
elif command -v ${algorithm}sum >/dev/null 2>&1; then ${algorithm}sum ${input}
${perl}elif command -v ${algorithm} >/dev/null 2>&1; then ${algorithm} -q ${input}
elif command -v openssl >/dev/null 2>&1; then openssl dgst -${algorithm} -r ${input}
else printf 'NOTOOL\\n'
fi
printf 'END\\n'`;
}

/** The hash in a tool's output, or null. */
export function parseChecksum(
  output: string,
  algorithm: Algorithm,
): string | null {
  const match = new RegExp(
    `^([0-9a-fA-F]{${LENGTHS[algorithm]}})(\\s|$)`,
    "m",
  ).exec(output);
  return match ? match[1].toLowerCase() : null;
}

/** Reads the whole file over SFTP and hashes it here. */
export async function checksumOverSftp(
  sftp: SFTPWrapper,
  file: string,
  algorithm: Algorithm,
  signal: AbortSignal,
  onBytes: (read: number) => void,
): Promise<string> {
  const stream = await createFileReadStream(sftp, file);
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash(algorithm);
    let read = 0;
    const stop = () => {
      stream.destroy();
      reject(new Error("Cancelled"));
    };
    signal.addEventListener("abort", stop, { once: true });
    const end = () => signal.removeEventListener("abort", stop);
    stream.on("data", (chunk: Buffer) => {
      hash.update(chunk);
      read += chunk.length;
      onBytes(read);
    });
    stream.on("error", (error: Error) => {
      end();
      reject(error);
    });
    stream.on("end", () => {
      end();
      resolve(hash.digest("hex"));
    });
    if (signal.aborted) stop();
  });
}
