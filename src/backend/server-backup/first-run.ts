/**
 * Restoring on a server nobody uses yet, from the first run screen. Open to
 * whoever could make the first account there, and closed right after.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Request } from "express";
import { desktopAutoSessionRefusal } from "../auth/desktop-auto-session.js";
import { resolveDatabaseDialect } from "../database/db/dialect.js";
import {
  createCurrentCredentialRepository,
  createCurrentHostRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import { isEmbeddedBackend } from "../http/embedded-host.js";
import { databaseLogger } from "../logging/logger.js";
import { getLocalVersion } from "../utils/app-version.js";
import { restartServer } from "../utils/restart.js";
import { dataDir } from "./backups.js";
import { freeBytes, RESTORE_DIR } from "./files.js";
import { BackupProblem, type BackupProblemCode } from "./problem.js";
import { restoreBackup } from "./restore.js";
import { isRestoring, setRestoring } from "./restoring.js";
import { failedRestore } from "./swap.js";

/** Small enough for the usual limits of a proxy in front of Termix. */
export const PART_BYTES = 8 * 1024 * 1024;
const SPARE_BYTES = 64 * 1024 * 1024;
const UPLOAD_LASTS_MS = 60 * 60 * 1000;
/** Time for the browser to read how it went. */
const RESTART_AFTER_MS = 1500;

interface Upload {
  id: string;
  file: string;
  size: number;
  received: number;
  writing: boolean;
  timer: NodeJS.Timeout;
}

interface Status {
  step: "idle" | "checking" | "restoring" | "restarting" | "failed";
  percent: number;
  code: BackupProblemCode | null;
}

let upload: Upload | null = null;
let status: Status = { step: "idle", percent: 0, code: null };

/** Whether someone uses this server. A new desktop app has its own account. */
export async function serverInUse(): Promise<boolean> {
  const users = createCurrentUserRepository();
  const count = await users.countAll();
  if (count === 0) return false;
  if (!isEmbeddedBackend() || count > 1) return true;
  const [user] = await users.listAll();
  if (user.username !== "local" || user.passwordHash) return true;
  const [hosts, credentials] = await Promise.all([
    createCurrentHostRepository().listByUserId(user.id),
    createCurrentCredentialRepository().listByUserId(user.id),
  ]);
  return hosts.length > 0 || credentials.length > 0;
}

export async function mayRestore(req: Request): Promise<boolean> {
  if (isEmbeddedBackend() && desktopAutoSessionRefusal(req) !== null) {
    return false;
  }
  return isRestoring() || !(await serverInUse());
}

export function restoreStatus() {
  const failed = failedRestore(dataDir());
  return {
    ...status,
    /** A restored server that did not start, so this one came back. */
    undone: failed
      ? { createdAt: failed.createdAt, version: failed.version }
      : null,
  };
}

function dropUpload(): void {
  if (!upload) return;
  clearTimeout(upload.timer);
  fs.rmSync(upload.file, { force: true });
  upload = null;
}

function keepUpload(current: Upload): void {
  clearTimeout(current.timer);
  current.timer = setTimeout(() => {
    if (upload === current && !isRestoring()) dropUpload();
  }, UPLOAD_LASTS_MS);
  current.timer.unref();
}

/** A new upload takes the place of the last one. */
export async function startUpload(size: number): Promise<string> {
  if (isRestoring()) throw new BackupProblem("busy", "A restore is running");
  dropUpload();
  const dir = path.join(dataDir(), RESTORE_DIR);
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  if (size + SPARE_BYTES > freeBytes(dir)) {
    throw new BackupProblem("noSpace", "There is not enough free space");
  }
  const id = crypto.randomBytes(16).toString("hex");
  const file = path.join(dir, `upload-${id}`);
  await fs.promises.writeFile(file, "", { flag: "wx", mode: 0o600 });
  dropUpload();
  upload = {
    id,
    file,
    size,
    received: 0,
    writing: false,
    timer: setTimeout(() => {}, 0),
  };
  keepUpload(upload);
  status = { step: "idle", percent: 0, code: null };
  return id;
}

/**
 * Adds the next part. Returns how much is there, so a part that got lost on
 * the way is sent again, or null when there is no such upload.
 */
export async function addPart(
  id: string,
  offset: number,
  part: Buffer,
): Promise<number | null> {
  const current = upload;
  if (current?.id !== id || isRestoring()) return null;
  if (
    current.writing ||
    offset !== current.received ||
    offset + part.length > current.size
  ) {
    return current.received;
  }
  current.writing = true;
  try {
    await fs.promises.appendFile(current.file, part);
    current.received += part.length;
    keepUpload(current);
  } catch (error) {
    await fs.promises.truncate(current.file, current.received).catch(() => {});
    throw error;
  } finally {
    current.writing = false;
  }
  return current.received;
}

/** Runs on its own. The first run screen asks restoreStatus how it goes. */
export function startRestore(input: {
  id: string;
  passphrase: string;
  encryptionKey?: string;
  ipAddress?: string;
}): Promise<void> {
  const current = upload;
  if (isRestoring()) throw new BackupProblem("busy", "A restore is running");
  if (current?.id !== input.id || current.received !== current.size) {
    throw new BackupProblem("damaged", "The upload is not complete");
  }
  setRestoring(true);
  status = { step: "checking", percent: 0, code: null };
  return run(current, input);
}

async function run(
  current: Upload,
  input: { passphrase: string; encryptionKey?: string; ipAddress?: string },
): Promise<void> {
  let cleared = false;
  try {
    const dialect = resolveDatabaseDialect();
    const { getDb } = await import("../database/db/index.js");
    await restoreBackup({
      dataDir: dataDir(),
      file: current.file,
      passphrase: input.passphrase,
      encryptionKey: input.encryptionKey,
      version: getLocalVersion() ?? "unknown",
      desktop: isEmbeddedBackend(),
      dialect,
      ...(dialect !== "sqlite" && { db: getDb() }),
      inUse: serverInUse,
      by: "first run",
      ipAddress: input.ipAddress,
      onCleared: () => {
        cleared = true;
      },
      onProgress: (step, percent) => {
        status = { step, percent, code: null };
      },
    });
    status = { step: "restarting", percent: 100, code: null };
    dropUpload();
    restartSoon("restored from a backup");
  } catch (error) {
    const code = error instanceof BackupProblem ? error.code : "failed";
    status = { step: "failed", percent: 0, code };
    keepUpload(current);
    databaseLogger.error("Restoring a server backup failed", error, {
      operation: "server_restore",
      code,
    });
    // The database lost its empty tables, and a start makes them again.
    if (cleared) restartSoon("a restore failed");
    else setRestoring(false);
  }
}

function restartSoon(reason: string): void {
  setTimeout(() => restartServer(reason), RESTART_AFTER_MS).unref();
}
