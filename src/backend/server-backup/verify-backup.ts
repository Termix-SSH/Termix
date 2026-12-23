/**
 * Opens a new backup the way a restore would: decrypts it, checks every hash,
 * builds the database from it in a scratch folder, checks that database and
 * compares the counts with what was written.
 */

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { Worker } from "node:worker_threads";
import Database from "better-sqlite3";
import { SystemCrypto } from "../crypto/system-crypto.js";
import { onDisk } from "../utils/on-disk.js";
import { RESTORE_DIR } from "./files.js";
import { backupKey, walkBackup } from "./open-backup.js";
import { stageFile } from "./restore.js";
import { makeSqliteTables } from "./schema-now.js";
import { EMPTY_AFTER_RESTORE } from "./tables.js";
import {
  NOT_TRANSLATED,
  openSqliteWriter,
  type DatabaseWriter,
  type TableMode,
} from "./write-database.js";

const require = createRequire(import.meta.url);

/** The backup is bad, and no restore could use it. */
export class VerifyProblem extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VerifyProblem";
  }
}

// CommonJS in a string, like the copy worker, so no build has to find it.
const CHECK_WORKER = `"use strict";
const { parentPort, workerData } = require("node:worker_threads");
const Database = require(workerData.module);
const db = new Database(workerData.file, { fileMustExist: true });
if (workerData.key) db.key(Buffer.from(workerData.key));
const integrity = db.pragma("integrity_check", { simple: true });
const counts = workerData.tables.map((name) => [
  name,
  db.prepare('SELECT count(*) AS n FROM "' + name + '"').get().n,
]);
db.close();
parentPort.postMessage({ integrity, counts });
`;

interface Checked {
  integrity: string;
  counts: Array<[string, number]>;
}

function checkInWorker(
  file: string,
  key: Buffer | null,
  tables: string[],
): Promise<Checked> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(CHECK_WORKER, {
      eval: true,
      workerData: {
        module: onDisk(require.resolve("better-sqlite3")),
        file,
        key: key ? new Uint8Array(key) : null,
        tables,
      },
    });
    let found: Checked | null = null;
    worker.once("message", (message: Checked) => (found = message));
    worker.once("error", reject);
    worker.once("exit", () =>
      found ? resolve(found) : reject(new Error("The check did not finish")),
    );
  });
}

export interface VerifiedBackup {
  tables: number;
  rows: number;
  files: number;
}

export async function verifyBackup(
  file: string,
  passphrase: string,
  dataDir: string,
  options: {
    signal?: AbortSignal;
    onProgress?: (percent: number) => void;
  } = {},
): Promise<VerifiedBackup> {
  const { signal } = options;
  const key = await backupKey(file, passphrase);
  const root = path.join(dataDir, RESTORE_DIR);
  await fs.promises.mkdir(root, { recursive: true, mode: 0o700 });
  const dir = await fs.promises.mkdtemp(path.join(root, "verify-"));
  const plugins = path.join(dir, "plugins");
  const scratch = path.join(dir, "db.sqlite.pages");
  const databaseKey =
    process.env.DB_FILE_ENCRYPTION !== "false"
      ? await SystemCrypto.getInstance().getDatabaseKey()
      : null;
  let db: Database.Database | null = null;
  try {
    db = new Database(scratch);
    if (databaseKey) db.key(databaseKey);
    // Thrown away right after, so it does not have to survive a crash.
    db.pragma("journal_mode = MEMORY");
    db.pragma("synchronous = OFF");

    const size = Math.max(1, (await fs.promises.stat(file)).size);
    let read = 0;
    let mode: TableMode = "asBackedUp";
    let writer = null as DatabaseWriter | null;
    const written = new Map<string, number>();
    const { manifest } = await walkBackup(
      file,
      key,
      async (entry, start) => {
        if (entry.type === "settings") {
          mode = start.dialect === "sqlite" ? "asBackedUp" : "asThisVersion";
        } else if (entry.type === "file") {
          // Only the plugins are needed, for their tables.
          if (mode === "asThisVersion" && entry.path.startsWith("plugins/")) {
            await stageFile(dir, entry);
          }
        } else {
          if (!writer) {
            const steps =
              mode === "asThisVersion"
                ? await makeSqliteTables(db!, plugins)
                : [];
            writer = openSqliteWriter(db!, mode, steps);
          }
          written.set(
            entry.table.name,
            await writer.write(entry.table, entry.rows),
          );
        }
      },
      {
        signal,
        onRead: (bytes) => {
          read += bytes;
          options.onProgress?.(Math.min(99, Math.floor((read / size) * 100)));
        },
      },
    );
    if (!writer) throw new VerifyProblem("The backup has no tables");
    const leftOut = await writer.finish();
    db.close();
    db = null;

    const missing = new Set(
      leftOut.filter(({ column }) => !column).map(({ table }) => table),
    );
    const expected = new Map<string, number>();
    let files = 0;
    for (const part of manifest.parts) {
      if (part.type === "file") files++;
      if (part.type !== "table") continue;
      if (written.get(part.name) !== part.rows) {
        throw new VerifyProblem(`Rows of ${part.name} are missing`);
      }
      const skipped =
        missing.has(part.name) ||
        ((mode as TableMode) === "asThisVersion" &&
          NOT_TRANSLATED.has(part.name));
      if (skipped) continue;
      expected.set(
        part.name,
        EMPTY_AFTER_RESTORE.has(part.name) ? 0 : part.rows!,
      );
    }
    if (!expected.get("users")) {
      throw new VerifyProblem("The backup holds no accounts");
    }
    signal?.throwIfAborted();
    const found = await checkInWorker(scratch, databaseKey, [
      ...expected.keys(),
    ]);
    if (found.integrity !== "ok") {
      throw new VerifyProblem("The database in the backup is not whole");
    }
    for (const [name, count] of found.counts) {
      if (count !== expected.get(name)) {
        throw new VerifyProblem(`The count of ${name} does not match`);
      }
    }
    return {
      tables: written.size,
      rows: [...written.values()].reduce((sum, rows) => sum + rows, 0),
      files,
    };
  } finally {
    db?.close();
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}
