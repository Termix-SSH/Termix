/**
 * termix-recover restore: puts a full backup back from a shell. It works on
 * the data folder itself, so it also helps when Termix does not start.
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { Writable } from "node:stream";
import Database from "better-sqlite3";
import dotenv from "dotenv";
import { SystemCrypto } from "../crypto/system-crypto.js";
import { connectRemoteDatabase } from "../database/db/connect.js";
import { resolveDatabaseDialect } from "../database/db/dialect.js";
import { isEmbeddedBackend } from "../http/embedded-host.js";
import { BackupProblem } from "../server-backup/problem.js";
import {
  openRemoteSession,
  type RemoteDialect,
} from "../server-backup/remote-session.js";
import { restoreBackup } from "../server-backup/restore.js";
import { getLocalVersion } from "../utils/app-version.js";

export interface RestoreArgs {
  command: "restore";
  file: string;
  replace?: boolean;
  passphraseFile?: string;
  keyFile?: string;
}

export function parseRestoreArgs(argv: string[]): RestoreArgs | null {
  const parsed: RestoreArgs = { command: "restore", file: "" };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--replace") parsed.replace = true;
    else if (arg === "--passphrase-file" && argv[i + 1]) {
      parsed.passphraseFile = argv[++i];
    } else if (arg === "--key-file" && argv[i + 1]) {
      parsed.keyFile = argv[++i];
    } else if (arg.startsWith("--") || parsed.file) return null;
    else parsed.file = arg;
  }
  return parsed.file ? parsed : null;
}

const readSecret = (file: string) =>
  fs.readFileSync(file, "utf8").replace(/\r?\n$/, "");

/** Typed without showing it, or the first line of what is piped in. */
async function ask(question: string): Promise<string> {
  const { stdin } = process;
  if (stdin.isTTY) process.stderr.write(question);
  const reader = readline.createInterface({
    input: stdin,
    output: new Writable({ write: (_chunk, _encoding, done) => done() }),
    terminal: stdin.isTTY,
  });
  try {
    return await new Promise((resolve) => {
      reader.once("line", resolve);
      reader.once("close", () => resolve(""));
    });
  } finally {
    reader.close();
    if (stdin.isTTY) process.stderr.write("\n");
  }
}

async function sqliteInUse(dataDir: string): Promise<boolean> {
  const plain = path.join(dataDir, "db.sqlite");
  const encrypted = process.env.DB_FILE_ENCRYPTION !== "false";
  const file = encrypted ? `${plain}.pages` : plain;
  if (!fs.existsSync(file)) {
    return [plain, `${plain}.encrypted`, `${plain}.pages`].some((name) =>
      fs.existsSync(name),
    );
  }
  try {
    const db = new Database(file, { fileMustExist: true });
    try {
      if (encrypted) db.key(await SystemCrypto.getInstance().getDatabaseKey());
      return db.prepare("SELECT 1 FROM users LIMIT 1").get() !== undefined;
    } finally {
      db.close();
    }
  } catch {
    // It can't be read, but it is still someone's data.
    return true;
  }
}

async function remoteInUse(
  dialect: RemoteDialect,
  db: unknown,
): Promise<boolean> {
  const session = await openRemoteSession(dialect, db);
  try {
    const found = await session.query("SELECT 1 FROM users LIMIT 1");
    return found.length > 0;
  } catch (error) {
    const { code } = (error as { cause?: { code?: string } }).cause ??
      (error as { code?: string }) ?? { code: "" };
    if (code === "42P01" || code === "ER_NO_SUCH_TABLE") return false;
    throw error;
  } finally {
    session.close();
  }
}

export async function runRestore(
  args: RestoreArgs,
  dataDir: string,
): Promise<number> {
  try {
    fs.accessSync(args.file, fs.constants.R_OK);
  } catch {
    console.error(`Can't read ${args.file}`);
    return 1;
  }
  const settings = path.join(dataDir, ".env");
  if (fs.existsSync(settings)) {
    dotenv.config({ path: settings, quiet: true, override: true });
  }
  process.env.DATA_DIR = dataDir;

  const passphrase = args.passphraseFile
    ? readSecret(args.passphraseFile)
    : await ask("Passphrase of the backup: ");
  let encryptionKey = args.keyFile ? readSecret(args.keyFile) : undefined;

  const dialect = resolveDatabaseDialect();
  const db =
    dialect === "sqlite" ? undefined : await connectRemoteDatabase(dialect);
  let cleared = false;
  const attempt = () =>
    restoreBackup({
      dataDir,
      file: args.file,
      passphrase,
      encryptionKey,
      version: getLocalVersion() ?? "unknown",
      desktop: isEmbeddedBackend(),
      dialect,
      db,
      inUse: () =>
        dialect === "sqlite" ? sqliteInUse(dataDir) : remoteInUse(dialect, db),
      replace: args.replace,
      by: "recovery command",
      onCleared: () => {
        cleared = true;
      },
      onProgress: showProgress,
    });

  try {
    let result;
    try {
      result = await attempt();
    } catch (error) {
      const missing =
        error instanceof BackupProblem && error.code === "keyNeeded";
      if (!missing || !process.stdin.isTTY) throw error;
      endProgress();
      encryptionKey = await ask("ENCRYPTION_KEY of the backed up server: ");
      result = await attempt();
    }
    endProgress();
    console.log(
      `The backup from ${result.start.createdAt} (Termix ${result.start.version}) is ready: ${result.users} user(s), ${result.hosts} host(s).`,
    );
    for (const { table, column, rows } of result.leftOut) {
      console.log(
        `  Not restored: ${column ? `${table}.${column}` : table} (${rows} rows)`,
      );
    }
    console.log(
      "Restart Termix now to use it (in Docker: docker restart termix). Everyone has to sign in again.",
    );
    if (args.replace) {
      console.log(
        "The data it replaces is kept in backups/ in the data folder.",
      );
    }
    return 0;
  } catch (error) {
    endProgress();
    if (error instanceof BackupProblem) {
      console.error(error.message);
      if (error.code === "notEmpty" && dialect === "sqlite" && !args.replace) {
        console.error("Add --replace to replace it. The old data is kept.");
      }
      if (error.code === "keyNeeded") {
        console.error("Give it with --key-file <file>.");
      }
    } else {
      console.error("The restore failed:", error);
    }
    console.error(
      cleared
        ? "The empty database was cleared. Restart Termix before you try again."
        : "Nothing was changed.",
    );
    return 1;
  } finally {
    const { $client } = (db ?? {}) as { $client?: { end?(): Promise<void> } };
    await $client?.end?.();
  }
}

let shown = "";
function showProgress(step: "checking" | "restoring", percent: number): void {
  if (!process.stderr.isTTY) return;
  const text = `${step === "checking" ? "Checking" : "Restoring"} ${percent}%`;
  if (text === shown) return;
  shown = text;
  process.stderr.write(`\r${text}   `);
}
function endProgress(): void {
  if (shown) process.stderr.write("\n");
  shown = "";
}
