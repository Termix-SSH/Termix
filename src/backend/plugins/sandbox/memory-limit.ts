/** The memory this box or container allows, and how much of it is used. */

import fs from "node:fs";
import os from "node:os";

export interface MemoryLimit {
  mb: number;
  /** A container limit, or the machine's memory. */
  source: "container" | "system";
}

export const MB = 1024 * 1024;

/** The container's memory limit when it has one, else the machine's memory. */
export function readMemoryLimit(
  read: (file: string) => string = (file) => fs.readFileSync(file, "utf8"),
  totalBytes: number = os.totalmem(),
): MemoryLimit {
  const system = { mb: Math.round(totalBytes / MB), source: "system" as const };
  for (const file of [
    "/sys/fs/cgroup/memory.max",
    "/sys/fs/cgroup/memory/memory.limit_in_bytes",
  ]) {
    let text: string;
    try {
      text = read(file).trim();
    } catch {
      continue;
    }
    const bytes = Number(text);
    // "max", or v1's huge number, means no limit.
    if (!Number.isFinite(bytes) || bytes <= 0 || bytes >= totalBytes) {
      return system;
    }
    return { mb: Math.round(bytes / MB), source: "container" };
  }
  return system;
}

const CGROUP_V2_USAGE = [
  "/sys/fs/cgroup/memory.current",
  "/sys/fs/cgroup/memory.stat",
  "inactive_file",
] as const;

const CGROUP_V1_USAGE = [
  "/sys/fs/cgroup/memory/memory.usage_in_bytes",
  "/sys/fs/cgroup/memory/memory.stat",
  "total_inactive_file",
] as const;

/**
 * An estimate of the container's working set: what its cgroup is charged,
 * less the inactive page cache the kernel can reclaim (as `kubectl top` and
 * `docker stats` show it), or null when it can't be read. Summing each
 * process's RSS counts the node binary and libraries they share once per
 * plugin.
 *
 * With a limit, cgroup v1 counts too. Without one only v2 does: its root
 * cgroup has no memory.current, so the file is there only inside a container's
 * own cgroup, while v1's root memory.usage_in_bytes is the whole machine.
 */
export function readContainerUsage(limited: boolean): number | null {
  const read = (file: string) => fs.readFileSync(file, "utf8");
  for (const [usageFile, statFile, inactiveKey] of limited
    ? [CGROUP_V2_USAGE, CGROUP_V1_USAGE]
    : [CGROUP_V2_USAGE]) {
    let usage: number;
    try {
      usage = Number(read(usageFile).trim());
    } catch {
      continue;
    }
    if (!Number.isFinite(usage) || usage <= 0) return null;
    let inactive = 0;
    try {
      const line = read(statFile)
        .split("\n")
        .find((l) => l.startsWith(`${inactiveKey} `));
      inactive = Number(line?.split(" ")[1]);
    } catch {
      // no stat file: count the cache too
    }
    // The two files are read apart: a cache sample as large as usage is
    // stale, and a malformed one says nothing, so keep the raw figure.
    return Number.isFinite(inactive) && inactive >= 0 && inactive < usage
      ? usage - inactive
      : usage;
  }
  return null;
}

/** Megabytes left under the container's own limit, or null without one. */
export function containerHeadroomMb(): number | null {
  const limit = readMemoryLimit();
  if (limit.source !== "container") return null;
  const used = readContainerUsage(true);
  return used === null ? null : limit.mb - used / MB;
}
