/** Backups made in the app: started here, kept in DATA_DIR/backups/server. */

import fs from "node:fs";
import path from "node:path";
import { getAuditUsername, logAudit } from "../audit/audit-logger.js";
import { isEmbeddedBackend } from "../http/embedded-host.js";
import { jobs } from "../jobs/jobs.js";
import { databaseLogger } from "../logging/logger.js";
import { getLocalVersion } from "../utils/app-version.js";
import { BACKUP_DIR, freeBytes, isRecording, listDataFiles } from "./files.js";
import { databaseBytes, writeBackupFile } from "./make-backup.js";
import { BackupProblem } from "./problem.js";

const NAME = /^termix-[\w.-]{1,80}\.tmxbackup$/;
/** Kept free, so a backup never fills the disk of a running server. */
const SPARE_BYTES = 64 * 1024 * 1024;

export interface StoredBackup {
  name: string;
  size: number;
  createdAt: string;
}

export const dataDir = () => process.env.DATA_DIR || "./db/data";
const folder = () => path.join(dataDir(), BACKUP_DIR);

/** Newest first. */
export async function listBackups(): Promise<StoredBackup[]> {
  const names = await fs.promises.readdir(folder()).catch(() => []);
  const found: StoredBackup[] = [];
  for (const name of names) {
    const stat = await backupFile(name);
    if (!stat) continue;
    found.push({ name, size: stat.size, createdAt: stat.createdAt });
  }
  return found.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The backup with this name, or null when it is not one of ours. */
export async function backupFile(
  name: string,
): Promise<{ file: string; size: number; createdAt: string } | null> {
  if (!NAME.test(name)) return null;
  const file = path.resolve(folder(), name);
  const stat = await fs.promises.lstat(file).catch(() => null);
  if (!stat?.isFile()) return null;
  return { file, size: stat.size, createdAt: stat.mtime.toISOString() };
}

/** About how much goes in a backup, before it is packed. */
export async function measureData(): Promise<{
  data: number;
  recordings: number;
}> {
  const size = { data: databaseBytes(dataDir()), recordings: 0 };
  for await (const file of listDataFiles(dataDir())) {
    size[isRecording(file.path) ? "recordings" : "data"] += file.size;
  }
  return size;
}

export interface NewBackup {
  ownerId: string;
  passphrase: string;
  recordings: boolean;
  outsideKeys: boolean;
  ipAddress?: string;
  userAgent?: string;
}

let running = false;
export const isBackingUp = () => running;

function newName(): string {
  const time = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  const version = (getLocalVersion() ?? "").replace(/[^\w.-]/g, "");
  return `termix-${version || "unknown"}-${time.replace("T", "-")}.tmxbackup`;
}

/**
 * Starts the job and returns once it runs. Throws a BackupProblem when it
 * can't start: "busy" or "noSpace".
 */
export async function startBackup(
  input: NewBackup,
): Promise<{ name: string; jobId: string; finished: Promise<void> }> {
  if (running) {
    throw new BackupProblem("busy", "A backup is already being made");
  }
  running = true;
  try {
    const size = await measureData();
    const needed = size.data + (input.recordings ? size.recordings : 0);
    if (needed + SPARE_BYTES > freeBytes(dataDir())) {
      throw new BackupProblem("noSpace", "There is not enough free space");
    }
    const name = newName();
    const stop = new AbortController();
    const job = jobs.start({
      ownerId: input.ownerId,
      kind: "server_backup",
      featureId: "server-backup",
      title: { key: "jobs.title.serverBackup" },
      // Its own row would be in the backup, as a job that never ended.
      persist: false,
      stop: () => stop.abort(),
    });
    const finished = run(input, name, job, stop.signal).finally(() => {
      running = false;
    });
    return { name, jobId: job.id, finished };
  } catch (error) {
    running = false;
    throw error;
  }
}

async function run(
  input: NewBackup,
  name: string,
  job: ReturnType<typeof jobs.start>,
  signal: AbortSignal,
): Promise<void> {
  const { recordings, outsideKeys } = input;
  const audit = async (success: boolean, details: Record<string, unknown>) =>
    logAudit({
      userId: input.ownerId,
      username: await getAuditUsername(input.ownerId),
      action: "create_server_backup",
      resourceType: "server_backup",
      resourceName: name,
      details: JSON.stringify({ recordings, outsideKeys, ...details }),
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      success,
    });
  try {
    let shown = -1;
    const result = await writeBackupFile(
      {
        dataDir: dataDir(),
        passphrase: input.passphrase,
        recordings,
        outsideKeys,
        version: getLocalVersion() ?? "unknown",
        desktop: isEmbeddedBackend(),
        signal,
        onProgress: (done, total) => {
          const percent = total
            ? Math.min(99, Math.floor((done / total) * 100))
            : 0;
          if (percent <= shown) return;
          shown = percent;
          job.update({ percent });
        },
      },
      path.join(folder(), name),
    );
    const { skipped, size } = result;
    if (skipped.length > 0) {
      databaseLogger.warn("Some files are not in the server backup", {
        operation: "server_backup",
        files: skipped.slice(0, 20),
        count: skipped.length,
      });
    }
    await audit(true, { size, skipped: skipped.length });
    job.done(
      skipped.length > 0
        ? {
            key: "jobs.detail.backupSkipped",
            params: { count: skipped.length },
          }
        : null,
    );
  } catch (error) {
    if (signal.aborted) {
      job.stopped();
    } else {
      const full = (error as NodeJS.ErrnoException)?.code === "ENOSPC";
      job.fail({
        key: full ? "jobs.detail.backupNoSpace" : "jobs.detail.backupFailed",
      });
      databaseLogger.error("Server backup failed", error, {
        operation: "server_backup",
      });
    }
    await audit(false, { stopped: signal.aborted });
  }
}

/** False when there was no such backup. */
export async function deleteBackup(name: string): Promise<boolean> {
  const found = await backupFile(name);
  if (!found) return false;
  await fs.promises.rm(found.file, { force: true });
  return true;
}
