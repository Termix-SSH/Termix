/**
 * The encrypted outside of a backup file.
 *
 * Header, then chunks of 64 KiB, each sealed with AES-256-GCM. The nonce is a
 * random prefix, the chunk number and a flag that is only set on the last
 * chunk, and the header is authenticated with every chunk. So a chunk that was
 * changed, moved, dropped or added fails, and so does a file that was cut off,
 * even exactly between two chunks.
 */

import crypto from "node:crypto";
import { Transform, type TransformCallback } from "node:stream";
import { passphraseKey } from "../auth/passwords.js";
import { BackupProblem, damaged } from "./problem.js";

const MAGIC = Buffer.from("TERMIXBK", "latin1");
const FORMAT = 1;
const SALT_BYTES = 16;
const PREFIX_BYTES = 7;
const TAG_BYTES = 16;
export const CHUNK_BYTES = 64 * 1024;
/** magic, format, memory, passes, lanes, salt, nonce prefix */
export const HEADER_BYTES =
  MAGIC.length + 1 + 4 + 4 + 1 + SALT_BYTES + PREFIX_BYTES;

const MEMORY_KIB = 64 * 1024;
const PASSES = 3;
const LANES = 1;
// A file says how hard its key is to make. These cap what it may ask for.
const MAX_MEMORY_KIB = 256 * 1024;
const MAX_PASSES = 10;
const MAX_LANES = 4;

interface Header {
  memory: number;
  passes: number;
  lanes: number;
  salt: Buffer;
  prefix: Buffer;
  raw: Buffer;
}

export function newHeader(): Header {
  const salt = crypto.randomBytes(SALT_BYTES);
  const prefix = crypto.randomBytes(PREFIX_BYTES);
  const numbers = Buffer.alloc(10);
  numbers.writeUInt8(FORMAT, 0);
  numbers.writeUInt32BE(MEMORY_KIB, 1);
  numbers.writeUInt32BE(PASSES, 5);
  numbers.writeUInt8(LANES, 9);
  return {
    memory: MEMORY_KIB,
    passes: PASSES,
    lanes: LANES,
    salt,
    prefix,
    raw: Buffer.concat([MAGIC, numbers, salt, prefix]),
  };
}

export function parseHeader(raw: Buffer): Header {
  if (
    raw.length < HEADER_BYTES ||
    !raw.subarray(0, MAGIC.length).equals(MAGIC)
  ) {
    throw new BackupProblem("notABackup", "This is not a Termix server backup");
  }
  let at = MAGIC.length;
  if (raw.readUInt8(at) !== FORMAT) {
    throw new BackupProblem(
      "newerFormat",
      "This backup was made by a newer Termix. Update this server first",
    );
  }
  const memory = raw.readUInt32BE(at + 1);
  const passes = raw.readUInt32BE(at + 5);
  const lanes = raw.readUInt8(at + 9);
  at += 10;
  if (
    lanes < 1 ||
    lanes > MAX_LANES ||
    passes < 1 ||
    passes > MAX_PASSES ||
    memory < 8 * lanes ||
    memory > MAX_MEMORY_KIB
  ) {
    throw damaged();
  }
  return {
    memory,
    passes,
    lanes,
    salt: Buffer.from(raw.subarray(at, at + SALT_BYTES)),
    prefix: Buffer.from(raw.subarray(at + SALT_BYTES, HEADER_BYTES)),
    raw: Buffer.from(raw.subarray(0, HEADER_BYTES)),
  };
}

export function fileKey(passphrase: string, header: Header): Promise<Buffer> {
  return passphraseKey(passphrase.normalize("NFC"), {
    memory: header.memory,
    passes: header.passes,
    parallelism: header.lanes,
    salt: header.salt,
    length: 32,
  });
}

function nonce(header: Header, index: number, last: boolean): Buffer {
  if (index > 0xffffffff) {
    throw new BackupProblem("tooBig", "The backup is too big");
  }
  const out = Buffer.alloc(12);
  header.prefix.copy(out, 0);
  out.writeUInt32BE(index, PREFIX_BYTES);
  out.writeUInt8(last ? 1 : 0, 11);
  return out;
}

/** Seals everything written to it. The header comes out first. */
export class SealStream extends Transform {
  private waiting: Buffer[] = [];
  private size = 0;
  private index = 0;

  constructor(
    private readonly header: Header,
    private readonly key: Buffer,
  ) {
    super();
    this.push(header.raw);
  }

  private seal(plain: Buffer, last: boolean): void {
    const cipher = crypto.createCipheriv(
      "aes-256-gcm",
      this.key,
      nonce(this.header, this.index++, last),
    );
    cipher.setAAD(this.header.raw);
    this.push(
      Buffer.concat([
        cipher.update(plain),
        cipher.final(),
        cipher.getAuthTag(),
      ]),
    );
  }

  override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    done: TransformCallback,
  ): void {
    try {
      this.waiting.push(chunk);
      this.size += chunk.length;
      // One full chunk always stays behind, since it may be the last one.
      if (this.size > CHUNK_BYTES) {
        let all = Buffer.concat(this.waiting);
        while (all.length > CHUNK_BYTES) {
          this.seal(all.subarray(0, CHUNK_BYTES), false);
          all = all.subarray(CHUNK_BYTES);
        }
        this.waiting = [all];
        this.size = all.length;
      }
      done();
    } catch (error) {
      done(error as Error);
    }
  }

  override _flush(done: TransformCallback): void {
    try {
      this.seal(Buffer.concat(this.waiting), true);
      done();
    } catch (error) {
      done(error as Error);
    }
  }
}

/**
 * Opens what SealStream wrote, header included. Nothing comes out of a chunk
 * before the chunk was checked.
 */
export class OpenStream extends Transform {
  private waiting: Buffer[] = [];
  private size = 0;
  private index = 0;
  private header: Header | null = null;

  constructor(private readonly key: Buffer) {
    super();
  }

  private open(sealed: Buffer, last: boolean): void {
    if (sealed.length < TAG_BYTES) throw damaged();
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      this.key,
      nonce(this.header!, this.index, last),
      { authTagLength: TAG_BYTES },
    );
    decipher.setAAD(this.header!.raw);
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
    let plain: Buffer;
    try {
      plain = Buffer.concat([
        decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)),
        decipher.final(),
      ]);
    } catch {
      // The first chunk is always whole, so it tells a wrong passphrase from
      // damage further on. Only a file under 64 KiB cannot tell them apart.
      throw this.index === 0
        ? new BackupProblem(
            "wrongPassphrase",
            "The passphrase is wrong, or the start of the file is damaged",
          )
        : damaged();
    }
    this.index++;
    if (plain.length > 0) this.push(plain);
  }

  override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    done: TransformCallback,
  ): void {
    try {
      this.waiting.push(chunk);
      this.size += chunk.length;
      const sealed = CHUNK_BYTES + TAG_BYTES;
      if (!this.header) {
        if (this.size < HEADER_BYTES) return done();
        const all = Buffer.concat(this.waiting);
        this.header = parseHeader(all);
        this.waiting = [all.subarray(HEADER_BYTES)];
        this.size = all.length - HEADER_BYTES;
      }
      if (this.size > sealed) {
        let all = Buffer.concat(this.waiting);
        while (all.length > sealed) {
          this.open(all.subarray(0, sealed), false);
          all = all.subarray(sealed);
        }
        this.waiting = [all];
        this.size = all.length;
      }
      done();
    } catch (error) {
      done(error as Error);
    }
  }

  override _flush(done: TransformCallback): void {
    try {
      if (!this.header) parseHeader(Buffer.concat(this.waiting));
      this.open(Buffer.concat(this.waiting), true);
      done();
    } catch (error) {
      done(error as Error);
    }
  }
}
