import { formatUptime } from "../util.js";
import {
  execCommand,
  execPowerShell,
  type HostPlatform,
} from "../../../hosts/commands.js";
import type { Client } from "ssh2";

interface Uptime {
  seconds: number | null;
  formatted: string | null;
}

async function collectDarwinUptimeMetrics(client: Client): Promise<Uptime> {
  let uptimeSeconds: number | null = null;
  let uptimeFormatted: string | null = null;

  try {
    const bootTimeOut = await execCommand(client, "sysctl -n kern.boottime");
    // "{ sec = 1700000000, usec = 123456 } Thu Nov 16 ..."
    const match = bootTimeOut.stdout.match(/sec\s*=\s*(\d+)/);
    if (match) {
      const bootSeconds = Number(match[1]);
      if (Number.isFinite(bootSeconds)) {
        uptimeSeconds = Math.max(0, Date.now() / 1000 - bootSeconds);
        uptimeFormatted = formatUptime(uptimeSeconds);
      }
    }
  } catch {
    // expected
  }

  return {
    seconds: uptimeSeconds,
    formatted: uptimeFormatted,
  };
}

async function collectWindowsUptimeMetrics(client: Client): Promise<Uptime> {
  let uptimeSeconds: number | null = null;
  let uptimeFormatted: string | null = null;

  try {
    const { stdout } = await execPowerShell(
      client,
      "$os=Get-CimInstance Win32_OperatingSystem; [PSCustomObject]@{seconds=((Get-Date) - $os.LastBootUpTime).TotalSeconds} | ConvertTo-Json -Compress",
    );
    const parsed = JSON.parse(stdout.trim());
    const seconds = Number(parsed?.seconds);
    if (Number.isFinite(seconds)) {
      uptimeSeconds = Math.max(0, seconds);
      uptimeFormatted = formatUptime(uptimeSeconds);
    }
  } catch {
    // expected
  }

  return {
    seconds: uptimeSeconds,
    formatted: uptimeFormatted,
  };
}

export function collectUptimeMetrics(
  client: Client,
  platform: HostPlatform,
): Promise<Uptime> {
  return platform === "windows"
    ? collectWindowsUptimeMetrics(client)
    : collectDarwinUptimeMetrics(client);
}

/** Uptime from /proc/uptime. */
export function readUptime(text = ""): Uptime {
  const seconds = text ? Number(text.split(/\s+/)[0]) : NaN;
  return Number.isFinite(seconds)
    ? { seconds, formatted: formatUptime(seconds) }
    : { seconds: null, formatted: null };
}
