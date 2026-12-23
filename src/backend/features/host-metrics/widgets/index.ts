import type { Client } from "ssh2";
import type { HostPlatform } from "../../../hosts/commands.js";
import type { FeatureLogger } from "../../shared/logger.js";
import type { MetricsState } from "../state.js";
import { collectCpuMetrics } from "./cpu-collector.js";
import { collectDiskMetrics } from "./disk-collector.js";
import { collectFirewallMetrics } from "./firewall-collector.js";
import { collectGpuMetrics, type GpuMetrics } from "./gpu-collector.js";
import { collectLoginStats } from "./login-stats-collector.js";
import { collectMemoryMetrics } from "./memory-collector.js";
import { collectNetworkMetrics } from "./network-collector.js";
import { collectPortsMetrics } from "./ports-collector.js";
import { collectProcessesMetrics } from "./processes-collector.js";
import { collectSwapMetrics } from "./swap-collector.js";
import { collectSystemMetrics } from "./system-collector.js";
import { collectTemperatureMetrics } from "./temperature-collector.js";
import { collectUptimeMetrics } from "./uptime-collector.js";
import type {
  FirewallMetrics,
  PortsMetrics,
  WidgetType,
} from "../../../../types/host-metrics/stats-widgets.js";

export interface CollectorTarget {
  client: Client;
  platform: HostPlatform;
  hostId: number;
  sudoPassword?: string;
  samples: MetricsState["rateSamples"];
  excludedMounts: string[];
  monitoredMounts: Array<{ path: string; label?: string }>;
  defaultMount?: string | null;
  log: FeatureLogger;
}

/** For a number a server may not have: any error gives the fallback. */
function optional<T>(
  collect: (target: CollectorTarget) => Promise<T>,
  fallback: T,
) {
  return (target: CollectorTarget) => collect(target).catch(() => fallback);
}

/**
 * Everything one sample reads from a server, in this order. A new one is a
 * file in this folder, a line here, and its card in the UI's cards/index.tsx.
 */
export const COLLECTORS = {
  // First, so a restart is seen before the rates are worked out.
  uptime: async ({ client, platform, hostId, samples }: CollectorTarget) => {
    const uptime = await collectUptimeMetrics(client, platform);
    samples.observeUptime(hostId, uptime.seconds);
    return uptime;
  },
  cpu: (t: CollectorTarget) =>
    collectCpuMetrics(t.client, t.platform, t.hostId, t.samples.cpu),
  memory: (t: CollectorTarget) => collectMemoryMetrics(t.client, t.platform),
  swap: (t: CollectorTarget) => collectSwapMetrics(t.client, t.platform, t.log),
  disk: (t: CollectorTarget) =>
    collectDiskMetrics(
      t.client,
      t.excludedMounts,
      t.monitoredMounts,
      t.platform,
      t.defaultMount,
    ),
  network: (t: CollectorTarget) =>
    collectNetworkMetrics(t.client, t.platform, t.hostId, t.samples.network),
  processes: (t: CollectorTarget) => collectProcessesMetrics(t.client),
  system: (t: CollectorTarget) => collectSystemMetrics(t.client, t.platform),
  login_stats: optional((t) => collectLoginStats(t.client), {
    recentLogins: [],
    failedLogins: [],
    totalLogins: 0,
    uniqueIPs: 0,
  }),
  ports: optional<PortsMetrics>((t) => collectPortsMetrics(t.client), {
    source: "none",
    ports: [],
  }),
  firewall: optional<FirewallMetrics>(
    (t) => collectFirewallMetrics(t.client, t.sudoPassword),
    { type: "none", status: "unknown", chains: [] },
  ),
  temperature: optional((t) => collectTemperatureMetrics(t.client), {
    source: "none",
    highestCelsius: null,
    sensors: [],
  }),
  gpu: optional<GpuMetrics>((t) => collectGpuMetrics(t.client), {
    source: "none",
    gpus: [],
    processes: [],
  }),
} satisfies Record<WidgetType, (target: CollectorTarget) => Promise<unknown>>;

export type Collected = {
  [K in keyof typeof COLLECTORS]: Awaited<ReturnType<(typeof COLLECTORS)[K]>>;
};

/** Runs them one after another, so a small server is not hit all at once. */
export async function runCollectors(
  target: CollectorTarget,
): Promise<Collected> {
  const out: Record<string, unknown> = {};
  for (const [name, collect] of Object.entries(COLLECTORS)) {
    out[name] = await collect(target);
  }
  return out as Collected;
}
