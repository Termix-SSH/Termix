import fs from "fs";
import path from "path";
import { getErrorMessage } from "../utils/error-message.js";
import { TOO_OLD_DATABASE_ERROR } from "./db/upgrade-guard.js";

/**
 * db.sqlite.encrypted, the one file releases up to 26.12 kept the whole
 * database in: four bytes with the length of the header, the header as JSON,
 * then the database sealed as one piece. It is only read, never written.
 */
export interface EncryptedFile {
  file: string;
  iv: string;
  tag: string;
  /** Where the sealed database starts, and how long it is. */
  offset: number;
  size: number;
}

interface Header {
  iv: string;
  tag: string;
  version: string;
  algorithm: string;
  dataSize?: number;
}

const VERSION = "v2";
const ALGORITHM = "aes-256-gcm";
/** Far more than the few hundred bytes the header of a real file takes. */
const MAX_HEADER_BYTES = 64 * 1024;

function readHeader(file: string): { header: Header; offset: number } {
  const fd = fs.openSync(file, "r");
  try {
    const length = Buffer.alloc(4);
    if (fs.readSync(fd, length, 0, 4, 0) < 4) throw new Error("It is empty");
    const size = length.readUInt32BE(0);
    if (size === 0 || size > MAX_HEADER_BYTES) {
      throw new Error("Its header has an impossible length");
    }
    const json = Buffer.alloc(size);
    fs.readSync(fd, json, 0, size, 4);
    const header = JSON.parse(json.toString("utf8")) as Header;
    if (!header.iv || !header.tag || !header.version) {
      throw new Error("Its header is not complete");
    }
    return { header, offset: 4 + size };
  } finally {
    fs.closeSync(fd);
  }
}

/** What is needed to open the file. Throws when it can't be one, or is too old. */
export function readEncryptedFile(file: string): EncryptedFile {
  let found: ReturnType<typeof readHeader>;
  try {
    found = readHeader(file);
  } catch (error) {
    // Versions before 26.10 kept the header in a file of its own.
    if (fs.existsSync(`${file}.meta`)) {
      throw new Error(TOO_OLD_DATABASE_ERROR, { cause: error });
    }
    throw new Error(
      `Could not read database: ${file} is not a valid encrypted file. ${getErrorMessage(error)}`,
      { cause: error },
    );
  }
  const { header, offset } = found;
  if (header.version === "v1") throw new Error(TOO_OLD_DATABASE_ERROR);
  if (header.version !== VERSION) {
    throw new Error(`Unsupported encryption version: ${header.version}`);
  }
  if (header.algorithm !== ALGORITHM) {
    throw new Error(`Unsupported algorithm: ${header.algorithm}`);
  }
  const size = fs.statSync(file).size - offset;
  if (header.dataSize !== undefined && size !== header.dataSize) {
    throw new Error(
      `Encrypted file size mismatch: expected ${header.dataSize} bytes but got ${size} bytes. ` +
        `This indicates corrupted files or interrupted write operation.`,
    );
  }
  return { file, iv: header.iv, tag: header.tag, offset, size };
}

export function isEncryptedDatabaseFile(file: string): boolean {
  if (!fs.existsSync(file)) return false;
  // Versions before 26.10 kept the header in a file of its own.
  if (fs.existsSync(`${file}.meta`)) return true;
  try {
    const { header } = readHeader(file);
    return header.version === VERSION && header.algorithm === ALGORITHM;
  } catch {
    return false;
  }
}

/** For a file none of the known keys opens. */
export function wrongKeyError(file: string): Error {
  const dataDir = path.dirname(file);
  const envPath = path.join(dataDir, ".env");
  return new Error(
    `Database decryption authentication failed. This usually means:\n` +
      `1. DATABASE_KEY has changed or is missing from ${envPath}\n` +
      `2. ${path.basename(file)} was damaged, for example by a crash while it was written\n` +
      `\nDebug info:\n` +
      `- .env file exists: ${fs.existsSync(envPath)}\n` +
      `- DATABASE_KEY in environment: ${!!process.env.DATABASE_KEY}`,
  );
}
