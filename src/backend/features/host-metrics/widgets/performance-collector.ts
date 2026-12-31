import type { HostPlatform } from "../../../hosts/commands.js";
import type { ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { sampleSections } from "../../../hosts/scripts/index.js";
import {
  DARWIN_PERFORMANCE_SCRIPTS,
  parseDarwinPerformance,
} from "./performance-darwin.js";
import { parseLinuxPerformance } from "./performance-linux.js";
import {
  json,
  type PerformanceGroup,
  type PerformanceResult,
  type PerformanceSample,
  type PerformanceSamples,
} from "./performance-shared.js";
import {
  parseWindowsPerformance,
  WINDOWS_PERFORMANCE_SCRIPT,
} from "./performance-windows.js";

export {
  numeric,
  type PerformanceGroup,
  type PerformanceSamples,
} from "./performance-shared.js";
export const HARDWARE_REFRESH_MS = 5 * 60_000;

export function buildPerformanceScript(
  platform: HostPlatform,
  groups: PerformanceGroup[],
  hardware: Record<string, unknown[]> = {},
): string {
  if (platform === "windows")
    return (
      "$groups = @(" +
      groups.map((g) => "'" + g + "'").join(",") +
      ")\n" +
      "$hardware = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" +
      Buffer.from(JSON.stringify(hardware)).toString("base64") +
      "')) | ConvertFrom-Json\n" +
      WINDOWS_PERFORMANCE_SCRIPT
    );
  return groups.map((g) => DARWIN_PERFORMANCE_SCRIPTS[g]).join("\n");
}

export function parsePerformance(
  output: string | Record<string, string>,
  platform: HostPlatform,
  previous?: PerformanceSample,
  at = Date.now(),
): { result: PerformanceResult; sample: PerformanceSample } {
  const sample: PerformanceSample = { at, uptime: null, cpu: {}, disks: {} };
  if (typeof output === "string" && platform === "windows")
    return {
      result: parseWindowsPerformance(output, previous, sample),
      sample,
    };
  const sections = typeof output === "string" ? sampleSections(output) : output;
  const result =
    platform === "linux"
      ? parseLinuxPerformance(sections, previous, sample)
      : parseDarwinPerformance(sections);
  return { result, sample };
}

/**
 * The hardware details of one Windows sample: the script, with what is already
 * known about the hardware, and the reader of what it printed.
 */
export function windowsPerformance(
  samples: PerformanceSamples,
  hostId: number,
  groups: PerformanceGroup[],
) {
  const previous = samples.get(hostId);
  const now = Date.now();
  const hardware = Object.fromEntries(
    Object.entries(previous?.hardware ?? {})
      .filter(
        ([, value]) => now >= value.at && now - value.at < HARDWARE_REFRESH_MS,
      )
      .map(([name, value]) => [name, value.rows]),
  );
  return {
    script: groups.length
      ? buildPerformanceScript("windows", groups, hardware)
      : undefined,
    read(output: string | undefined): PerformanceResult {
      if (!groups.length) return {};
      if (!output) {
        samples.delete(hostId);
        return {};
      }
      const parsed = parsePerformance(output, "windows", previous);
      const rows = json(output)?.hardware;
      if (rows && typeof rows === "object" && !Array.isArray(rows))
        parsed.sample.hardware = Object.fromEntries(
          Object.entries(rows)
            .filter(([, value]) => Array.isArray(value))
            .map(([name, value]) => [
              name,
              {
                at: Object.hasOwn(hardware, name)
                  ? previous!.hardware![name].at
                  : now,
                rows: value as unknown[],
              },
            ]),
        );
      samples.set(hostId, parsed.sample);
      return parsed.result;
    },
  };
}

export function enrichPerformance(
  metrics: Pick<ServerMetrics, "cpu" | "memory" | "disk" | "network">,
  extra: PerformanceResult,
): void {
  if (extra.cpu) metrics.cpu.details = extra.cpu;
  if (extra.perCore) {
    metrics.cpu.perCore = extra.perCore;
    metrics.cpu.coreIds = extra.coreIds;
  }
  if (extra.memory) metrics.memory.details = extra.memory;
  if (extra.devices) metrics.disk.devices = extra.devices;
  if (extra.adapters) {
    metrics.network ??= { interfaces: [] };
    metrics.network.interfaces ??= [];
    for (const [name, details] of Object.entries(extra.adapters)) {
      const iface = metrics.network.interfaces.find((i) => i.name === name);
      if (iface) iface.details = details;
      else
        metrics.network.interfaces.push({
          name,
          ip: details.ipv4?.[0] ?? details.ipv6?.[0] ?? "",
          state: extra.adapterStates?.[name] ?? "UNKNOWN",
          details,
          rxRateBps: null,
          txRateBps: null,
        });
    }
  }
}
