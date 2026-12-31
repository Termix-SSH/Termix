/**
 * Writes a whole server into one encrypted file. Everything is streamed, so
 * its size does not matter for memory.
 */

import fs from "node:fs";
import path from "node:path";
import { Readable, type Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import { SystemCrypto } from "../crypto/system-crypto.js";
import { publishFile } from "../utils/sync-to-disk.js";
import { endOfEntries, writeEntry, type EntryHead } from "./container.js";
import { fileKey, newHeader, SealStream } from "./envelope.js";
import {
  isPluginCode,
  isRecording,
  listDataFiles,
  RESTORE_DIR,
  type DataFile,
} from "./files.js";
import { keyId, keysOutside, readSettingsFile } from "./keys.js";
import { encodeRows } from "./rows.js";
import type { BackupTable, DatabaseReader } from "./tables.js";

const MIN_PASSPHRASE = 12;
export const MAX_PASSPHRASE = 1024;

/** The first entry: what this backup is, before any of it is read. */
export interface BackupStart {
  version: string;
  dialect: string;
  flavor: string;
  /** Made by the desktop app's own local server. */
  desktop: boolean;
  createdAt: string;
  recordings: boolean;
  /** Keys the backup does not hold, since they are kept outside Termix. */
  missingKeys: string[];
  encryptionKeyId: string;
}

export interface BackupPart {
  type: "settings" | "table" | "file";
  name: string;
  bytes: number;
  sha256: string;
  rows?: number;
}

/** The last entry: every part with its hash. */
export interface BackupManifest {
  parts: BackupPart[];
  /** Files that could not be read, or changed too much to copy. */
  skipped: string[];
}

export interface BackupOptions {
  dataDir: string;
  passphrase: string;
  recordings: boolean;
  /** Put keys in that come from the environment or a secret file. */
  outsideKeys: boolean;
  version: string;
  desktop: boolean;
  openReader?: (tempDir: string) => Promise<DatabaseReader>;
  signal?: AbortSignal;
  /** Bytes read so far, out of about `total`. */
  onProgress?: (done: number, total: number) => void;
}

export interface BackupResult {
  tables: number;
  rows: number;
  files: number;
  skipped: string[];
  start: BackupStart;
}

export function assertPassphrase(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length < MIN_PASSPHRASE ||
    value.length > MAX_PASSPHRASE
  ) {
    throw new RangeError(
      `The passphrase needs ${MIN_PASSPHRASE} to ${MAX_PASSPHRASE} characters`,
    );
  }
}

async function* readFile(file: DataFile): AsyncGenerator<Buffer> {
  // A link put in place after the listing is not followed.
  const handle = await fs.promises.open(
    file.full,
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0),
  );
  try {
    yield* handle.createReadStream({
      autoClose: false,
      highWaterMark: 256 * 1024,
    }) as AsyncIterable<Buffer>;
  } finally {
    await handle.close();
  }
}

const canRead = (file: DataFile) =>
  fs.promises.access(file.full, fs.constants.R_OK).then(
    () => true,
    () => false,
  );

/** Size of the SQLite file, or nothing known for a remote database. */
export function databaseBytes(dataDir: string): number {
  for (const name of ["db.sqlite.pages", "db.sqlite"]) {
    try {
      const { size } = fs.statSync(path.join(dataDir, name));
      if (size > 0) return size;
    } catch {
      // Not this one.
    }
  }
  return 0;
}

export async function writeBackup(
  options: BackupOptions,
  out: Writable,
): Promise<BackupResult> {
  assertPassphrase(options.passphrase);
  const { dataDir, signal } = options;
  const openReader =
    options.openReader ?? (await import("./read-database.js")).openLiveReader;

  const skipped: string[] = [];
  const plugins: DataFile[] = [];
  const others: DataFile[] = [];
  const listing = listDataFiles(dataDir, (file) => skipped.push(file));
  for await (const file of listing) {
    if (!options.recordings && isRecording(file.path)) continue;
    if (!(await canRead(file))) skipped.push(file.path);
    else (isPluginCode(file.path) ? plugins : others).push(file);
  }
  const total =
    [...plugins, ...others].reduce((sum, { size }) => sum + size, 0) +
    databaseBytes(dataDir);

  const outside = await keysOutside();
  const start: BackupStart = {
    version: options.version,
    dialect: "",
    flavor: "",
    desktop: options.desktop,
    createdAt: new Date().toISOString(),
    recordings: options.recordings,
    missingKeys: options.outsideKeys ? [] : outside,
    encryptionKeyId: keyId(await SystemCrypto.getInstance().getEncryptionKey()),
  };
  const parts: BackupPart[] = [];
  let done = 0;
  let rows = 0;
  const count = (bytes: number) => {
    done += bytes;
    options.onProgress?.(Math.min(done, total), total);
  };

  async function* part(
    info: Pick<BackupPart, "type" | "name">,
    head: EntryHead,
    body: AsyncIterable<Buffer> | Iterable<Buffer>,
    rowsRead?: () => number,
  ): AsyncGenerator<Buffer> {
    const written = yield* writeEntry(head, body);
    parts.push({ ...info, ...written, ...(rowsRead && { rows: rowsRead() }) });
  }

  async function* tablePart(
    reader: DatabaseReader,
    table: BackupTable,
  ): AsyncGenerator<Buffer> {
    let own = 0;
    const body = encodeRows(reader.rows(table), () => own++);
    async function* counted() {
      for await (const chunk of body) {
        yield chunk;
        count(chunk.length);
      }
    }
    yield* part(
      { type: "table", name: table.name },
      {
        type: "table",
        name: table.name,
        columns: table.columns.map(({ name, type }) => ({ name, type })),
        create: table.create,
        after: table.after,
        auto: table.auto,
      },
      counted(),
      () => own,
    );
    rows += own;
  }

  async function* filePart(file: DataFile): AsyncGenerator<Buffer> {
    async function* counted() {
      for await (const chunk of readFile(file)) {
        yield chunk;
        count(chunk.length);
      }
    }
    // Opened first: a file that went away since the listing is skipped, and
    // one that fails half way stops the backup instead of going in cut off.
    const body = counted();
    let first: IteratorResult<Buffer>;
    try {
      first = await body.next();
    } catch {
      skipped.push(file.path);
      return;
    }
    async function* whole() {
      if (first.done) return;
      yield first.value;
      yield* body;
    }
    yield* part(
      { type: "file", name: file.path },
      {
        type: "file",
        path: file.path,
        mode: file.mode,
        mtimeMs: file.mtimeMs,
      },
      whole(),
    );
  }

  const reader = await openReader(path.join(dataDir, RESTORE_DIR, "work"));
  const tables = reader.tables.length;
  start.dialect = reader.dialect;
  start.flavor = reader.flavor;

  async function* everything(): AsyncGenerator<Buffer> {
    yield* writeEntry({ type: "start", ...start }, []);
    yield* part({ type: "settings", name: "settings" }, { type: "settings" }, [
      Buffer.from(await readSettingsFile(dataDir, options.outsideKeys)),
    ]);
    // Plugins come before the rows: restoring into another type of database
    // makes their tables first. The rest comes after, so the database is not
    // held in a long transaction while recordings are copied.
    for (const file of plugins) yield* filePart(file);
    for (const table of reader.tables) yield* tablePart(reader, table);
    await reader.close();
    for (const file of others) yield* filePart(file);
    const manifest: BackupManifest = { parts, skipped };
    yield* writeEntry({ type: "manifest" }, [
      Buffer.from(JSON.stringify(manifest)),
    ]);
    yield endOfEntries();
  }

  try {
    const header = newHeader();
    const key = await fileKey(options.passphrase, header);
    await pipeline(
      Readable.from(everything(), { objectMode: false }),
      zlib.createGzip({ level: 6 }),
      new SealStream(header, key),
      out,
      { signal },
    );
  } finally {
    await reader.close();
  }
  return {
    tables,
    rows,
    files: parts.filter(({ type }) => type === "file").length,
    skipped,
    start,
  };
}

/**
 * Makes a backup file. It has its final name only once it is whole and on
 * the disk.
 */
export async function writeBackupFile(
  options: BackupOptions,
  target: string,
): Promise<BackupResult & { size: number }> {
  await fs.promises.mkdir(path.dirname(target), {
    recursive: true,
    mode: 0o700,
  });
  const temp = `${target}.part`;
  try {
    const result = await writeBackup(
      options,
      fs.createWriteStream(temp, { flags: "wx", mode: 0o600 }),
    );
    publishFile(temp, target);
    return { ...result, size: (await fs.promises.stat(target)).size };
  } catch (error) {
    await fs.promises.rm(temp, { force: true });
    throw error;
  }
}
