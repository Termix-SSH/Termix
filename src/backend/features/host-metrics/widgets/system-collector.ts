import {
  execCommand,
  execPowerShell,
  type HostPlatform,
} from "../../../hosts/commands.js";
import type { Client } from "ssh2";

interface SystemFacts {
  hostname: string | null;
  kernel: string | null;
  os: string | null;
  arch?: string | null;
  platform?: "darwin" | "freebsd" | "windows";
}

async function collectWindowsSystemMetrics(
  client: Client,
): Promise<SystemFacts> {
  let hostname: string | null = null;
  let kernel: string | null = null;
  let os: string | null = null;

  try {
    const { stdout } = await execPowerShell(
      client,
      "$os=Get-CimInstance Win32_OperatingSystem; [PSCustomObject]@{hostname=$env:COMPUTERNAME; kernel=[System.Environment]::OSVersion.Version.ToString(); os=$os.Caption} | ConvertTo-Json -Compress",
    );
    const parsed = JSON.parse(stdout.trim());
    hostname = parsed?.hostname ? String(parsed.hostname) : null;
    kernel = parsed?.kernel ? String(parsed.kernel) : null;
    os = parsed?.os ? String(parsed.os).trim() : null;
  } catch {
    // expected
  }

  return { hostname, kernel, os };
}

export async function collectSystemMetrics(
  client: Client,
  platform: HostPlatform,
): Promise<SystemFacts> {
  if (platform === "windows") return collectWindowsSystemMetrics(client);
  try {
    const { stdout } = await execCommand(
      client,
      'hostname; uname -r; echo "$(sw_vers -productName) $(sw_vers -productVersion)"',
    );
    const [hostname, kernel, os] = stdout.split("\n").map((l) => l.trim());
    return {
      hostname: hostname || null,
      kernel: kernel || null,
      os: os || null,
    };
  } catch {
    return { hostname: null, kernel: null, os: null };
  }
}

/** Name, kernel and system from the sample's sections. */
export function readSystem(text: Record<string, string>): SystemFacts {
  const os = (text.OSNAME ?? "")
    .replace(/^PRETTY_NAME=/, "")
    .replace(/^(["'])(.*)\1$/, "$2");
  return {
    hostname: text.HOSTNAME || null,
    kernel: text.KERNEL || null,
    os: os || null,
  };
}
