/**
 * Reads a backup file. The first pass only checks: the passphrase, that no
 * byte was changed or is missing, every hash, every name and every statement.
 * Nothing is written before that pass went through the whole file.
 */

import fs from "node:fs";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import { readEntries, type ReadEntry } from "./container.js";
import { assertSafeDdl } from "./ddl-check.js";
import { fileKey, HEADER_BYTES, OpenStream, parseHeader } from "./envelope.js";
import { assertSafePath } from "./files.js";
import { encryptionKeyIn } from "./keys.js";
import type { BackupManifest, BackupPart, BackupStart } from "./make-backup.js";
import { BackupProblem, damaged } from "./problem.js";
import { decodeRows, type RowValue } from "./rows.js";
import { parseBackupTable, type BackupTable } from "./tables.js";
import type { DatabaseDialect } from "../database/db/dialect.js";

const MAX_SETTINGS_BYTES = 1024 * 1024;
const MAX_MANIFEST_BYTES = 256 * 1024 * 1024;
const DIALECTS = new Set(["sqlite", "postgres", "mysql"]);

export type BackupEntry =
  | { type: "settings"; text: string }
  | { type: "table"; table: BackupTable; rows: AsyncIterable<RowValue[]> }
  | {
      type: "file";
      path: string;
      mode: number;
      mtimeMs: number;
      body: AsyncIterable<Buffer>;
    };

export async function backupKey(
  file: string,
  passphrase: string,
): Promise<Buffer> {
  const handle = await fs.promises.open(file, "r");
  let head: Buffer;
  try {
    const { buffer, bytesRead } = await handle.read(
      Buffer.alloc(HEADER_BYTES),
      0,
      HEADER_BYTES,
      0,
    );
    head = buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
  return fileKey(passphrase, parseHeader(head));
}

async function readAll(entry: ReadEntry, max: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of entry.body) {
    size += chunk.length;
    if (size > max) throw damaged();
    // A frame is a view of a bigger buffer, which must not be kept alive.
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseStart(head: Record<string, unknown>): BackupStart {
  const start = head as unknown as BackupStart;
  const text = [
    start.version,
    start.dialect,
    start.flavor,
    start.createdAt,
    start.encryptionKeyId,
  ];
  if (
    text.some((value) => typeof value !== "string" || value.length > 100) ||
    !DIALECTS.has(start.dialect) ||
    !Array.isArray(start.missingKeys) ||
    start.missingKeys.some((name) => typeof name !== "string")
  ) {
    throw damaged();
  }
  return {
    version: start.version,
    dialect: start.dialect,
    flavor: start.flavor,
    desktop: start.desktop === true,
    createdAt: start.createdAt,
    recordings: start.recordings === true,
    missingKeys: start.missingKeys,
    encryptionKeyId: start.encryptionKeyId,
  };
}

function parseManifest(text: string): BackupManifest {
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(text);
  } catch {
    throw damaged();
  }
  if (!Array.isArray(manifest?.parts)) throw damaged();
  return {
    parts: manifest.parts,
    skipped: Array.isArray(manifest.skipped)
      ? manifest.skipped.filter((name) => typeof name === "string")
      : [],
  };
}

export interface OpenedBackup {
  start: BackupStart;
  manifest: BackupManifest;
}

/**
 * Walks the file once. `visit` gets each part and has to read its body; the
 * hashes are compared with the manifest at the end, so whatever `visit` made
 * only counts once this returned.
 */
export async function walkBackup(
  file: string,
  key: Buffer,
  visit: (entry: BackupEntry, start: BackupStart) => Promise<void>,
  options: { signal?: AbortSignal; onRead?: (bytes: number) => void } = {},
): Promise<OpenedBackup> {
  const input = fs.createReadStream(file, { highWaterMark: 256 * 1024 });
  if (options.onRead) {
    input.on("data", (chunk) => options.onRead?.(chunk.length));
  }
  let start: BackupStart | null = null;
  let manifest: BackupManifest | null = null;
  const seen: BackupPart[] = [];
  const names = new Set<string>();

  const read = async (source: Readable) => {
    for await (const entry of readEntries(source as AsyncIterable<Buffer>)) {
      const { head } = entry;
      if (manifest || (start === null) !== (head.type === "start")) {
        throw damaged();
      }
      const finish = async (info: Pick<BackupPart, "type" | "name">) => {
        for await (const rest of entry.body) void rest;
        if (!entry.result) throw damaged();
        const id = `${info.type}:${info.name}`;
        if (names.has(id)) throw damaged();
        names.add(id);
        seen.push({ ...info, ...entry.result });
      };
      switch (head.type) {
        case "start":
          start = parseStart(head);
          break;
        case "settings": {
          const text = await readAll(entry, MAX_SETTINGS_BYTES);
          await visit({ type: "settings", text }, start!);
          await finish({ type: "settings", name: "settings" });
          break;
        }
        case "table": {
          const table = parseBackupTable(head);
          await visit(
            {
              type: "table",
              table,
              rows: decodeRows(entry.body, table.columns.length),
            },
            start!,
          );
          await finish({ type: "table", name: table.name });
          break;
        }
        case "file": {
          assertSafePath(head.path);
          await visit(
            {
              type: "file",
              path: head.path,
              mode: Number(head.mode) & 0o777,
              mtimeMs: Number(head.mtimeMs) || 0,
              body: entry.body,
            },
            start!,
          );
          await finish({ type: "file", name: head.path });
          break;
        }
        case "manifest":
          manifest = parseManifest(await readAll(entry, MAX_MANIFEST_BYTES));
          break;
        default:
          throw damaged();
      }
    }
  };

  try {
    await pipeline(
      input,
      new OpenStream(key),
      zlib.createGunzip(),
      (source) => read(source as unknown as Readable),
      { signal: options.signal },
    );
  } catch (error) {
    // zlib only gets bytes that were checked, but a broken writer could
    // still have sealed a broken stream.
    if (/^Z_/.test(String((error as { code?: unknown })?.code))) {
      throw damaged();
    }
    throw error;
  }
  if (!start || !manifest) throw damaged();
  const { parts } = manifest as BackupManifest;
  const same =
    parts.length === seen.length &&
    seen.every(
      (part, i) =>
        parts[i]?.type === part.type &&
        parts[i].name === part.name &&
        parts[i].bytes === part.bytes &&
        parts[i].sha256 === part.sha256,
    );
  if (!same || seen[0]?.type !== "settings") throw damaged();
  return { start, manifest };
}

export interface CheckedBackup extends OpenedBackup {
  /** The key in the file, or null when it was kept out of it. */
  encryptionKey: string | null;
  users: number;
  hosts: number;
  tables: number;
  rows: number;
  files: number;
  fileBytes: number;
  rowBytes: number;
}

/** The whole file, without writing anything. `maxBytes` is the free space. */
export async function checkBackup(
  file: string,
  key: Buffer,
  options: {
    /** Throws for a backup this server cannot take, before the rest is read. */
    accept?: (start: BackupStart) => void;
    maxBytes?: number;
    signal?: AbortSignal;
    onRead?: (bytes: number) => void;
  } = {},
): Promise<CheckedBackup> {
  const max = options.maxBytes ?? Infinity;
  const found = {
    encryptionKey: null as string | null,
    users: 0,
    hosts: 0,
    tables: 0,
    rows: 0,
    files: 0,
    fileBytes: 0,
    rowBytes: 0,
  };
  const seenFiles = new Set<string>();
  const opened = await walkBackup(
    file,
    key,
    async (entry, start) => {
      if (entry.type === "settings") {
        options.accept?.(start);
        found.encryptionKey = encryptionKeyIn(entry.text);
      } else if (entry.type === "file") {
        // Two names that are one file on Windows and macOS.
        const name = entry.path.toLowerCase();
        if (seenFiles.has(name) && process.platform !== "linux") {
          throw damaged();
        }
        seenFiles.add(name);
        found.files++;
        for await (const chunk of entry.body) {
          found.fileBytes += chunk.length;
          // Stops at the first byte too many, however much a file claims.
          if (found.fileBytes > max) {
            throw new BackupProblem(
              "noSpace",
              "There is not enough free space for this backup",
            );
          }
        }
      } else {
        const { table } = entry;
        const dialect = start.dialect as DatabaseDialect;
        assertSafeDdl(table.create, dialect, "table");
        for (const statement of table.after) {
          assertSafeDdl(statement, dialect, "after");
        }
        found.tables++;
        let own = 0;
        for await (const row of entry.rows) {
          own++;
          for (const value of row) {
            found.rowBytes +=
              typeof value === "string" || Buffer.isBuffer(value)
                ? value.length
                : 8;
          }
          if (found.rowBytes > max) {
            throw new BackupProblem(
              "noSpace",
              "There is not enough free space for this backup",
            );
          }
        }
        found.rows += own;
        if (table.name === "users") found.users = own;
        if (table.name === "ssh_data") found.hosts = own;
      }
    },
    options,
  );
  return { ...opened, ...found };
}
