/**
 * Warns admins when the disk holding the data folder is nearly full, once per
 * level. The desktop app only speaks up when the disk is truly almost full.
 */
import fs from "fs";
import {
  createCurrentSettingsRepository,
  getCurrentSettingValue,
} from "../database/repositories/factory.js";
import { coreTimers } from "../schedule/timers.js";
import { systemLogger } from "../logging/logger.js";
import { sendCoreAlert } from "./core-notify.js";
import { getErrorMessage } from "../utils/error-message.js";

export type DiskLevel = "ok" | "low" | "full";

export interface DiskSpace {
  freeBytes: number;
  totalBytes: number;
  level: DiskLevel;
}

const GB = 1024 ** 3;
const CHECK_MS = 5 * 60_000;
const ALERTED_KEY = "disk_space_alerted";
const PROBLEM = "disk-space";
const RANK: Record<DiskLevel, number> = { ok: 0, low: 1, full: 2 };

export function diskLevel(
  free: number,
  total: number,
  desktop: boolean,
): DiskLevel {
  if (desktop) return free < GB ? "full" : "ok";
  const percent = total > 0 ? (free / total) * 100 : 100;
  if (percent < 3) return "full";
  if (percent < 10 || free < GB) return "low";
  return "ok";
}

const desktop = () => process.env.ELECTRON_EMBEDDED === "true";

/** Null where the platform cannot say. Counted like df does. */
export async function readDiskSpace(
  dir = process.env.DATA_DIR || "./db/data",
): Promise<DiskSpace | null> {
  try {
    const { blocks, bfree, bavail, bsize } = await fs.promises.statfs(dir);
    const free = bavail * bsize;
    const total = (blocks - bfree + bavail) * bsize;
    if (total <= 0) return null;
    return {
      freeBytes: free,
      totalBytes: total,
      level: diskLevel(free, total, desktop()),
    };
  } catch {
    return null;
  }
}

let alerted: DiskLevel | null = null;
let logged: DiskLevel = "ok";

function lastAlerted(): DiskLevel {
  if (alerted) return alerted;
  const stored = getCurrentSettingValue(ALERTED_KEY);
  return stored === "low" || stored === "full" ? stored : "ok";
}

async function remember(level: DiskLevel): Promise<void> {
  alerted = level;
  try {
    await createCurrentSettingsRepository().set(ALERTED_KEY, level);
  } catch (error) {
    // A full disk may refuse the write; memory still stops a repeat.
    systemLogger.warn("Could not save the disk space warning state", {
      operation: "disk_space_state",
      error: getErrorMessage(error),
    });
  }
}

function size(bytes: number): string {
  return bytes >= GB
    ? `${(bytes / GB).toFixed(1)} GB`
    : `${Math.round(bytes / 1024 ** 2)} MB`;
}

export async function checkDiskSpace(): Promise<void> {
  const space = await readDiskSpace();
  if (!space) return;
  const before = lastAlerted();
  const detail = `${size(space.freeBytes)} free of ${size(space.totalBytes)} on the disk that holds Termix's data.`;

  if (RANK[space.level] > RANK[before]) {
    const full = space.level === "full";
    if (logged !== space.level) {
      logged = space.level;
      systemLogger.warn(`Low disk space: ${detail}`, {
        operation: "disk_space_low",
      });
    }
    const told = await sendCoreAlert({
      title: full
        ? "The server's disk is almost full"
        : "The server is low on disk space",
      body: full
        ? `${detail} Saving data may start to fail.`
        : `${detail} Free some space soon.`,
      severity: full ? "critical" : "warning",
      category: "termix.disk-space",
      audience: "admins",
      context: { problemKey: PROBLEM },
    });
    // A new server has no admin yet, so it tries again at the next check.
    if (told > 0) await remember(space.level);
    return;
  }

  // Only a clear step back counts, so hovering at a limit stays quiet.
  const settled = diskLevel(space.freeBytes / 1.1, space.totalBytes, desktop());
  if (RANK[settled] >= RANK[before]) return;
  await remember(settled);
  if (settled !== "ok") return;
  await sendCoreAlert({
    title: "The server has disk space again",
    body: detail,
    severity: "success",
    category: "termix.disk-space",
    audience: "admins",
    context: { resolvesKey: PROBLEM },
  });
}

export function startDiskWatch(): void {
  coreTimers.every(CHECK_MS, checkDiskSpace, {
    id: "disk_space_check",
    runNow: true,
  });
}

/** Test seam: forgets what was alerted in this process. */
export function resetDiskWatchForTests(): void {
  alerted = null;
  logged = "ok";
}
