import { toFixedNum, kibToGiB } from "../util.js";
import { parseArcReclaimableBytes } from "./zfs-arc.js";
import { availableKb } from "../../../hosts/scripts/index.js";

interface MemoryUsage {
  percent: number | null;
  usedGiB: number | null;
  totalGiB: number | null;
  /** Reclaimable ZFS ARC, left out of usedGiB. */
  arcKb?: number;
}

/** Memory from /proc/meminfo and, on ZFS hosts, arcstats. */
export function readMemory(meminfo = "", arcstats = ""): MemoryUsage {
  const value = (key: string) => {
    const match = new RegExp(`^${key}:\\s+(\\d+)`, "m").exec(meminfo);
    return match ? Number(match[1]) : null;
  };
  const totalKb = value("MemTotal");
  const availKb = availableKb(value);
  if (!totalKb || availKb === null || availKb > totalKb)
    return { percent: null, usedGiB: null, totalGiB: null };
  const arcBytes = parseArcReclaimableBytes(arcstats) ?? 0;
  const arcKb = Math.min(Math.floor(arcBytes / 1024), totalKb - availKb);
  const usedKb = totalKb - availKb - arcKb;
  return {
    percent: toFixedNum((usedKb / totalKb) * 100, 0),
    usedGiB: toFixedNum(kibToGiB(usedKb), 2),
    totalGiB: toFixedNum(kibToGiB(totalKb), 2),
    ...(arcKb > 0 && { arcKb }),
  };
}
