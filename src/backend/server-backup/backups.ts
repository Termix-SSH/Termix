/** Backups made in the app: started here, kept in DATA_DIR/backups/server. */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getAuditUsername, logAudit } from "../audit/audit-logger.js";
import { isEmbeddedBackend } from "../http/embedded-host.js";
import { jobs } from "../jobs/jobs.js";
import { databaseLogger } from "../logging/logger.js";
import { S3Error } from "../network/s3/client.js";
import { getLocalVersion } from "../utils/app-version.js";
import { BACKUP_DIR, freeBytes, isRecording, listDataFiles } from "./files.js";
import { recordRun, type BackupRun } from "./history.js";
import { databaseBytes, writeBackupFile } from "./make-backup.js";
import { BackupProblem } from "./problem.js";
import { verifyBackup, VerifyProblem } from "./verify-backup.js";

const NAME = /^termix-[\w.-]{1,80}\.tmxbackup$/;
/** Kept free, so a backup never fills the disk of a running server. */
const SPARE_BYTES = 64 * 1024 * 1024;

export interface StoredBackup {
  name: string;
  size: number;
  createdAt: string;
}

export const dataDir = () => process.env.DATA_DIR || "./db/data";

const inside = (dir: string, parent: string) =>
  dir === parent || dir.startsWith(parent + path.sep);

/** TERMIX_BACKUP_DIR, or backups/server in the data folder. */
export function backupFolder(): string {
  const set = process.env.TERMIX_BACKUP_DIR?.trim();
  if (set) {
    const dir = path.resolve(set);
    const data = path.resolve(dataDir());
    // Anywhere else in the data folder, each backup would hold the ones
    // before it.
    if (!inside(dir, data) || inside(dir, path.join(data, "backups"))) {
      return dir;
    }
    databaseLogger.warn(
      "TERMIX_BACKUP_DIR is inside the data folder, so it is not used",
      { operation: "server_backup_folder" },
    );
  }
  return path.join(dataDir(), BACKUP_DIR);
}

/**
 * Part of every file name, so two servers that share a bucket never remove
 * each other's backups. A restored server gets a new one.
 */
export function instanceId(): string {
  const file = path.join(dataDir(), "backups", "instance-id");
  try {
    const found = fs.readFileSync(file, "utf8").trim();
    if (/^[0-9a-f]{8}$/.test(found)) return found;
  } catch {
    // Made now.
  }
  const id = crypto.randomBytes(4).toString("hex");
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, id, { mode: 0o600 });
  return id;
}

/** Newest first. */
export async function listBackups(): Promise<StoredBackup[]> {
  const names = await fs.promises.readdir(backupFolder()).catch(() => []);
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
  const file = path.resolve(backupFolder(), name);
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
  trigger?: BackupRun["trigger"];
  /** How many backups stay in the folder. All of them without it. */
  keep?: number;
  /** Sends the checked file elsewhere. */
  copy?: (
    name: string,
    file: string,
    signal: AbortSignal,
    onProgress: (percent: number) => void,
  ) => Promise<void>;
}

let running = false;
export const isBackingUp = () => running;

function newName(): string {
  const time = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  const version = (getLocalVersion() ?? "").replace(/[^\w.-]/g, "");
  return `termix-${version || "unknown"}-${time.replace("T", "-")}-${instanceId()}.tmxbackup`;
}

/**
 * The backup is written to the folder, then checked in the data folder, so
 * both need room.
 */
async function assertSpace(recordings: boolean): Promise<void> {
  const size = await measureData();
  const file = size.data + (recordings ? size.recordings : 0);
  // A copy of the database while it is written, and one while it is checked.
  const scratch = databaseBytes(dataDir()) * 3;
  const folder = backupFolder();
  await fs.promises.mkdir(folder, { recursive: true, mode: 0o700 });
  const shared =
    (await fs.promises.stat(folder)).dev ===
    (await fs.promises.stat(dataDir())).dev;
  const short = shared
    ? file + scratch + SPARE_BYTES > freeBytes(dataDir())
    : file + SPARE_BYTES > freeBytes(folder) ||
      scratch + SPARE_BYTES > freeBytes(dataDir());
  if (short) {
    throw new BackupProblem("noSpace", "There is not enough free space");
  }
}

/** Left while a backup runs, so one that never ended is noticed. */
const marker = () => path.join(dataDir(), "backups", "running.json");

/** What a server that stopped in the middle of a backup left behind. */
export async function takeInterrupted(): Promise<BackupRun | null> {
  // The marker is of the one being made now.
  return running ? null : takeLeftover();
}

async function takeLeftover(): Promise<BackupRun | null> {
  let found: Pick<BackupRun, "at" | "trigger" | "name">;
  try {
    found = JSON.parse(await fs.promises.readFile(marker(), "utf8"));
  } catch {
    return null;
  }
  await fs.promises.rm(marker(), { force: true });
  if (found.name) {
    await fs.promises.rm(path.join(backupFolder(), `${found.name}.part`), {
      force: true,
    });
  }
  return {
    ...found,
    size: null,
    ok: false,
    problem: "interrupted",
    copy: null,
  };
}

/**
 * Keeps this server's newest ones, and never removes the one just made. Another
 * server may use the same TERMIX_BACKUP_DIR.
 */
async function pruneFolder(keep: number, made: string): Promise<void> {
  const own = `-${instanceId()}.tmxbackup`;
  const others = (await listBackups()).filter(
    ({ name }) => name !== made && name.endsWith(own),
  );
  for (const { name } of others.slice(Math.max(0, keep - 1))) {
    await deleteBackup(name);
  }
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
    // Someone can start one before the server looked for it.
    const leftover = await takeLeftover();
    if (leftover) await recordRun(leftover);
    await assertSpace(input.recordings);
    const name = newName();
    await fs.promises.mkdir(path.dirname(marker()), {
      recursive: true,
      mode: 0o700,
    });
    await fs.promises.writeFile(
      marker(),
      JSON.stringify({
        at: new Date().toISOString(),
        trigger: input.trigger ?? "now",
        name,
      }),
    );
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

/** What went wrong, as a code the screen has words for. */
function problemOf(error: unknown, written: boolean): string {
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === "ENOSPC" || code === "SQLITE_FULL") return "noSpace";
  if (!written) return "failed";
  const bad =
    error instanceof VerifyProblem ||
    (error instanceof BackupProblem && error.code === "damaged");
  return bad ? "damaged" : "notChecked";
}

async function run(
  input: NewBackup,
  name: string,
  job: ReturnType<typeof jobs.start>,
  signal: AbortSignal,
): Promise<void> {
  const { recordings, outsideKeys, keep } = input;
  const trigger = input.trigger ?? "now";
  const file = path.join(backupFolder(), name);
  const audit = async (success: boolean, details: Record<string, unknown>) =>
    logAudit({
      userId: input.ownerId,
      username: await getAuditUsername(input.ownerId),
      // A scheduled one raises no alert of its own, only a failure does.
      action:
        trigger === "schedule"
          ? "scheduled_server_backup"
          : "create_server_backup",
      resourceType: "server_backup",
      resourceName: name,
      details: JSON.stringify({ recordings, outsideKeys, ...details }),
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      success,
    });

  let shown = -1;
  const show = (percent: number, detail?: string) => {
    const whole = Math.min(99, Math.floor(percent));
    if (whole <= shown && !detail) return;
    shown = Math.max(shown, whole);
    job.update({ percent: shown, ...(detail && { detail: { key: detail } }) });
  };

  const record: BackupRun = {
    at: new Date().toISOString(),
    trigger,
    name,
    size: null,
    ok: false,
    problem: null,
    copy: null,
  };
  let written = false;
  try {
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
          if (total) show((done / total) * 60);
        },
      },
      file,
    );
    written = true;
    const { skipped, size } = result;
    record.size = size;
    if (skipped.length > 0) {
      databaseLogger.warn("Some files are not in the server backup", {
        operation: "server_backup",
        files: skipped.slice(0, 20),
        count: skipped.length,
      });
    }

    show(60, "jobs.detail.backupChecking");
    await verifyBackup(file, input.passphrase, dataDir(), {
      signal,
      onProgress: (percent) => show(60 + percent * 0.2),
    });
    record.ok = true;

    if (input.copy) {
      show(80, "jobs.detail.backupCopying");
      try {
        await input.copy(name, file, signal, (percent) =>
          show(80 + percent * 0.19),
        );
        record.copy = "ok";
      } catch (error) {
        signal.throwIfAborted();
        record.ok = false;
        record.copy = "failed";
        record.problem = error instanceof S3Error ? error.problem : "failed";
        databaseLogger.error("The backup was not copied to the bucket", error, {
          operation: "server_backup_copy",
        });
      }
    }
    // The new one is good, so old ones can go even when the copy failed.
    if (keep) await pruneFolder(keep, name);

    await audit(record.ok, {
      size,
      skipped: skipped.length,
      copy: record.copy,
    });
    if (record.ok) {
      job.done(
        skipped.length > 0
          ? {
              key: "jobs.detail.backupSkipped",
              params: { count: skipped.length },
            }
          : null,
      );
    } else {
      job.fail({ key: "jobs.detail.backupCopyFailed" });
    }
  } catch (error) {
    if (signal.aborted) {
      job.stopped();
      await audit(false, { stopped: true });
      await fs.promises.rm(marker(), { force: true });
      // Stopped on purpose, so nothing to report.
      return;
    }
    record.ok = false;
    record.problem = problemOf(error, written);
    if (record.problem === "damaged") {
      await fs.promises.rm(file, { force: true });
      record.size = null;
    }
    job.fail({
      key:
        record.problem === "noSpace"
          ? "jobs.detail.backupNoSpace"
          : "jobs.detail.backupFailed",
    });
    databaseLogger.error("Server backup failed", error, {
      operation: "server_backup",
    });
    await audit(false, { problem: record.problem });
  }
  await fs.promises.rm(marker(), { force: true });
  await recordRun(record);
}

/** False when there was no such backup. */
export async function deleteBackup(name: string): Promise<boolean> {
  const found = await backupFile(name);
  if (!found) return false;
  await fs.promises.rm(found.file, { force: true });
  return true;
}
