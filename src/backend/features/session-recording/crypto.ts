import crypto from "node:crypto";
import fs from "node:fs/promises";

/**
 * Encrypted recordings are a run of frames: a 4 byte big endian length, then
 * a 12 byte IV, a 16 byte GCM tag and the ciphertext. Each frame is sealed on
 * its own, so a live session appends without reading the file back, a cut off
 * last frame only loses that frame, and a reader can start at any frame.
 * The Session Recording plugin wrote the same format.
 */
const MAGIC = Buffer.from("TMXREC1\n");
const IV_BYTES = 12;
const TAG_BYTES = 16;
const OVERHEAD = IV_BYTES + TAG_BYTES;
const MAX_FRAME = 64 * 1024 * 1024;
const READ_CHUNK = 256 * 1024;
const MAX_INDEXES = 8;

export function newRecordingKey(): Buffer {
  return crypto.randomBytes(32);
}

export function fileHeader(): Buffer {
  return Buffer.from(MAGIC);
}

export function sealFrame(key: Buffer, plain: Buffer): Buffer {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(OVERHEAD + body.length);
  return Buffer.concat([length, iv, cipher.getAuthTag(), body]);
}

function openFrame(key: Buffer, frame: Buffer): Buffer {
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    frame.subarray(0, IV_BYTES),
  );
  decipher.setAuthTag(frame.subarray(IV_BYTES, OVERHEAD));
  return Buffer.concat([
    decipher.update(frame.subarray(OVERHEAD)),
    decipher.final(),
  ]);
}

interface FrameIndex {
  /** Where each frame's body starts in the file, and its plain offset. */
  frames: Array<{ at: number; plainAt: number; plainSize: number }>;
  size: number;
}

const indexes = new Map<string, FrameIndex>();

/**
 * Reads ahead in blocks, so many small frames don't cost a read each. The bytes
 * are good until the next call, null means the file ends before.
 */
function blockReader(file: fs.FileHandle) {
  let buffer = Buffer.alloc(READ_CHUNK);
  let bufferAt = 0;
  let bufferSize = 0;
  return async (at: number, count: number): Promise<Buffer | null> => {
    if (at < bufferAt || at + count > bufferAt + bufferSize) {
      if (count > buffer.length) buffer = Buffer.alloc(count);
      bufferAt = at;
      bufferSize = (await file.read(buffer, 0, buffer.length, at)).bytesRead;
      if (bufferSize < count) return null;
    }
    return buffer.subarray(at - bufferAt, at - bufferAt + count);
  };
}

/** Walks the frame lengths. The bodies are not read. */
async function indexFrames(
  file: fs.FileHandle,
  fileSize: number,
): Promise<FrameIndex> {
  const bytes = blockReader(file);
  // A crash right at the start leaves only part of the magic.
  const head = Math.min(MAGIC.length, fileSize);
  if (!(await bytes(0, head))?.equals(MAGIC.subarray(0, head))) {
    throw new Error("Not an encrypted recording");
  }

  const index: FrameIndex = { frames: [], size: 0 };
  let at = MAGIC.length;
  while (at + 4 <= fileSize) {
    const length = (await bytes(at, 4))?.readUInt32BE(0);
    if (length === undefined) break;
    if (length < OVERHEAD || length > MAX_FRAME) {
      throw new Error("Recording frame is damaged");
    }
    // A cut off last frame is what a crash mid write leaves; keep the rest.
    if (at + 4 + length > fileSize) break;
    const plainSize = length - OVERHEAD;
    index.frames.push({ at: at + 4, plainAt: index.size, plainSize });
    index.size += plainSize;
    at += 4 + length;
  }
  return index;
}

export interface PlainRecording {
  /** Size of the plain bytes, for ranges. */
  size: number;
  /** The plain bytes from start up to, not including, end. */
  read: (start?: number, end?: number) => AsyncGenerator<Buffer>;
}

/** Opens a recording file for reading, decrypting when it has a key. */
export async function openPlain(
  path: string,
  key: Buffer | null,
): Promise<PlainRecording> {
  const { size: fileSize } = await fs.stat(path);
  if (!key) {
    return {
      size: fileSize,
      async *read(start = 0, end = fileSize) {
        const file = await fs.open(path, "r");
        try {
          let at = start;
          while (at < end) {
            const buffer = Buffer.alloc(Math.min(READ_CHUNK, end - at));
            const { bytesRead } = await file.read(buffer, 0, buffer.length, at);
            if (bytesRead === 0) return;
            at += bytesRead;
            yield buffer.subarray(0, bytesRead);
          }
        } finally {
          await file.close();
        }
      },
    };
  }

  const cacheKey = `${path}:${fileSize}`;
  let index = indexes.get(cacheKey);
  if (!index) {
    const file = await fs.open(path, "r");
    try {
      index = await indexFrames(file, fileSize);
    } finally {
      await file.close();
    }
    indexes.set(cacheKey, index);
    if (indexes.size > MAX_INDEXES) {
      indexes.delete(indexes.keys().next().value!);
    }
  }
  const { frames, size } = index;
  return {
    size,
    async *read(start = 0, end = size) {
      let low = 0;
      let high = frames.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        const frame = frames[middle];
        if (frame.plainAt + frame.plainSize <= start) low = middle + 1;
        else high = middle;
      }
      const file = await fs.open(path, "r");
      try {
        const bytes = blockReader(file);
        for (let i = low; i < frames.length; i++) {
          const { at, plainAt, plainSize } = frames[i];
          if (plainAt >= end) return;
          const sealed = await bytes(at, OVERHEAD + plainSize);
          if (!sealed) throw new Error("Recording is cut off");
          const plain = openFrame(key, sealed);
          yield plain.subarray(
            Math.max(0, start - plainAt),
            Math.min(plainSize, end - plainAt),
          );
        }
      } finally {
        await file.close();
      }
    },
  };
}

/** SHA-256 of a recording's plain bytes. */
export async function hashPlain(
  path: string,
  key: Buffer | null,
): Promise<string> {
  const hash = crypto.createHash("sha256");
  for await (const chunk of (await openPlain(path, key)).read()) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}
