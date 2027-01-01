import { parseCpuLine } from "../../../hosts/scripts/index.js";
import { toFixedNum } from "../util.js";

/**
 * CPU percent is derived from the delta against the previous poll's
 * /proc/stat sample rather than a same-poll double-read, so a poll does
 * not block for a fixed settle window. Keyed by host, and owned by the
 * poller so it goes away with the plugin.
 */
export type CpuSamples = Map<
  number,
  { total: number; idle: number; timestamp: number }
>;

// Parses macOS `top -l 1 -n 0` output, e.g.
// "CPU usage: 12.34% user, 5.67% sys, 81.99% idle"
export function parseDarwinCpuUsageLine(
  line: string,
): { percent: number } | undefined {
  const match = line.match(
    /(?<![\d.])([\d.]+)%\s*user,\s*([\d.]+)%\s*sys,\s*([\d.]+)%\s*idle/i,
  );
  if (!match) return undefined;
  const user = Number(match[1]);
  const sys = Number(match[2]);
  if (!Number.isFinite(user) || !Number.isFinite(sys)) return undefined;
  return { percent: Math.max(0, Math.min(100, user + sys)) };
}

interface CpuUsage {
  percent: number | null;
  cores: number | null;
  load: [number, number, number] | null;
}

/** CPU from /proc text. The percent needs the sample of the poll before. */
export function readCpu(
  text: { stat?: string; load?: string; cores?: string },
  hostId: number,
  samples: CpuSamples,
  at = Date.now(),
): CpuUsage {
  let percent: number | null = null;
  const line = text.stat?.split("\n").find((l) => l.startsWith("cpu "));
  const current = line ? parseCpuLine(line) : undefined;
  const previous = samples.get(hostId);
  if (current && previous) {
    const total = current.total - previous.total;
    const idle = current.idle - previous.idle;
    if (total > 0 && idle >= 0 && idle <= total)
      percent = ((total - idle) / total) * 100;
  }
  if (current) samples.set(hostId, { ...current, timestamp: at });

  const parts = (text.load ?? "").split(/\s+/).slice(0, 3).map(Number);
  const cores = Number(text.cores);
  return {
    percent: toFixedNum(percent, 0),
    cores: Number.isFinite(cores) && cores > 0 ? cores : null,
    load:
      parts.length === 3 && parts.every(Number.isFinite)
        ? (parts as [number, number, number])
        : null,
  };
}
