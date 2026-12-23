import {
  execCommand,
  execPowerShell,
  type HostPlatform,
} from "../../../hosts/commands.js";
import { withTimeout } from "../../../utils/with-timeout.js";
import { parseCpuLine } from "../../../hosts/scripts/index.js";
import { toFixedNum } from "../util.js";
import type { Client } from "ssh2";

/**
 * CPU percent is derived from the delta against the previous poll's
 * /proc/stat sample rather than a same-poll double-read, so a poll no longer
 * has to block for a fixed settle window. Keyed by host, and owned by the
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
    /([\d.]+)%\s*user,\s*([\d.]+)%\s*sys,\s*([\d.]+)%\s*idle/i,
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

async function collectDarwinCpuMetrics(client: Client): Promise<CpuUsage> {
  let cpuPercent: number | null = null;
  let cores: number | null = null;
  let loadTriplet: [number, number, number] | null = null;

  try {
    const [topOut, coresOut, loadOut] = await withTimeout(
      Promise.all([
        execCommand(client, "top -l 1 -n 0"),
        execCommand(client, "sysctl -n hw.ncpu"),
        execCommand(client, "sysctl -n vm.loadavg"),
      ]),
      25_000,
      "CPU metrics collection timeout",
    );

    const usageLine = topOut.stdout
      .split("\n")
      .find((l) => l.includes("CPU usage:"));
    const parsed = usageLine ? parseDarwinCpuUsageLine(usageLine) : undefined;
    if (parsed) cpuPercent = parsed.percent;

    const coresNum = Number((coresOut.stdout || "").trim());
    cores = Number.isFinite(coresNum) && coresNum > 0 ? coresNum : null;

    // sysctl -n vm.loadavg -> "{ 1.23 1.45 1.67 }"
    const loadMatch = loadOut.stdout.match(/([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
    if (loadMatch) {
      loadTriplet = [
        Number(loadMatch[1]),
        Number(loadMatch[2]),
        Number(loadMatch[3]),
      ].map((v) => (Number.isFinite(v) ? Number(v) : 0)) as [
        number,
        number,
        number,
      ];
    }
  } catch {
    cpuPercent = null;
    loadTriplet = null;
  }

  return {
    percent: toFixedNum(cpuPercent, 0),
    cores,
    load: loadTriplet,
  };
}

// No POSIX-style load average exists on Windows, so `load` always stays null.
async function collectWindowsCpuMetrics(client: Client): Promise<CpuUsage> {
  let cpuPercent: number | null = null;
  let cores: number | null = null;

  try {
    const { stdout } = await execPowerShell(
      client,
      "$cpu=(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average; $cores=(Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors; [PSCustomObject]@{cpu=$cpu; cores=$cores} | ConvertTo-Json -Compress",
      25000,
    );
    const parsed = JSON.parse(stdout.trim());
    const cpuNum = Number(parsed?.cpu);
    const coresNum = Number(parsed?.cores);
    cpuPercent =
      parsed?.cpu != null &&
      String(parsed.cpu).trim() !== "" &&
      Number.isFinite(cpuNum)
        ? Math.max(0, Math.min(100, cpuNum))
        : null;
    cores = Number.isFinite(coresNum) && coresNum > 0 ? coresNum : null;
  } catch {
    cpuPercent = null;
  }

  return {
    percent: toFixedNum(cpuPercent, 0),
    cores,
    load: null,
  };
}

export function collectCpuMetrics(
  client: Client,
  platform: HostPlatform,
): Promise<CpuUsage> {
  return platform === "windows"
    ? collectWindowsCpuMetrics(client)
    : collectDarwinCpuMetrics(client);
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
