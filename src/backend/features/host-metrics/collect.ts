import {
  collectPerformance,
  enrichPerformance,
  type PerformanceGroup,
} from "./widgets/performance-collector.js";
import type { ServerMetrics } from "../../../types/host-metrics/metrics.js";
import type { Client } from "ssh2";
import type { PluginSsh } from "@termix-ssh/plugin-sdk/backend";
import { detectHostPlatform } from "@termix-ssh/plugin-sdk/host-commands";
import { collectCpuMetrics } from "./widgets/cpu-collector.js";
import { collectMemoryMetrics } from "./widgets/memory-collector.js";
import { collectSwapMetrics } from "./widgets/swap-collector.js";
import { collectDiskMetrics } from "./widgets/disk-collector.js";
import { collectNetworkMetrics } from "./widgets/network-collector.js";
import { collectUptimeMetrics } from "./widgets/uptime-collector.js";
import { collectProcessesMetrics } from "./widgets/processes-collector.js";
import { collectSystemMetrics } from "./widgets/system-collector.js";
import { collectLoginStats } from "./widgets/login-stats-collector.js";
import { collectPortsMetrics } from "./widgets/ports-collector.js";
import { collectFirewallMetrics } from "./widgets/firewall-collector.js";
import { collectTemperatureMetrics } from "./widgets/temperature-collector.js";
import { collectGpuMetrics, type GpuMetrics } from "./widgets/gpu-collector.js";
import type {
  FirewallMetrics,
  PortsMetrics,
} from "../../../types/host-metrics/stats-widgets.js";
import {
  sudoPasswordOf,
  supportsMetrics,
  type MetricsHost,
} from "./helpers.js";
import { sessionKey, type MetricsSessions } from "./sessions.js";
import type { MetricsState } from "./state.js";
import type { CollectorRegistry } from "./collectors.js";
import type { MetricsLogger } from "./log.js";
import {
  collectRouterOsMetrics,
  isKnownRouterOs,
  isRouterOs,
} from "./routeros.js";

export function isHostKeyVerificationError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message.includes("Host denied (verification failed)") ||
      error.message.includes("Host key changed") ||
      // What core says since 26.11.2.
      /host's key (is not trusted yet|has changed)/i.test(error.message))
  );
}

export type CollectedMetrics = {
  cpu: Awaited<ReturnType<typeof collectCpuMetrics>> & ServerMetrics["cpu"];
  memory: Awaited<ReturnType<typeof collectMemoryMetrics>> &
    ServerMetrics["memory"];
  swap?: ServerMetrics["swap"];
  disk: Awaited<ReturnType<typeof collectDiskMetrics>> & ServerMetrics["disk"];
  network: Awaited<ReturnType<typeof collectNetworkMetrics>> &
    ServerMetrics["network"];
  uptime: Awaited<ReturnType<typeof collectUptimeMetrics>>;
  processes: Awaited<ReturnType<typeof collectProcessesMetrics>>;
  system: Awaited<ReturnType<typeof collectSystemMetrics>>;
  login_stats: Awaited<ReturnType<typeof collectLoginStats>>;
  ports: PortsMetrics;
  firewall: FirewallMetrics;
  temperature: Awaited<ReturnType<typeof collectTemperatureMetrics>>;
  gpu: GpuMetrics;
  /** Results from other plugins' collectors, by collector id. */
  extra?: Record<string, unknown>;
};

export interface CollectDeps {
  log: MetricsLogger;
  ssh: PluginSsh;
  state: MetricsState;
  sessions: MetricsSessions;
  collectors: CollectorRegistry;
}

async function optional<T>(collect: () => Promise<T>, fallback: T) {
  try {
    return await collect();
  } catch {
    return fallback;
  }
}

/**
 * One sample. Reuses a connection the person opened from the tab when there
 * is one, otherwise borrows the "stats" pool, which answers password prompts
 * only and fails fast on anything that needs a person.
 */
export async function collectMetrics(
  deps: CollectDeps,
  host: MetricsHost,
  mounts: {
    enabledWidgets?: string[];
    excludedMounts: string[];
    monitoredMounts: Array<{ path: string; label?: string }>;
    defaultMount?: string | null;
  },
  onAuthenticated?: () => void,
): Promise<CollectedMetrics> {
  const { ssh, state, sessions, collectors } = deps;
  const key = sessionKey(host.id, host.userId);
  if (
    !(await supportsMetrics(host, ssh, () => !!sessions.get(key)?.isConnected))
  ) {
    throw new Error("Metrics collection only supported for SSH hosts");
  }

  if (state.authFailures.shouldSkip(host.id)) {
    const reason = state.authFailures.getSkipReason(host.id);
    throw new Error(reason || "Authentication failed");
  }

  const cached = state.metricsCache.get(host.id) as CollectedMetrics | null;
  if (cached) {
    onAuthenticated?.();
    return cached;
  }

  return state.requestQueue.queueRequest(host.id, async () => {
    const existing = sessions.get(key);

    try {
      const routerOsSample = async (
        client: Client,
      ): Promise<CollectedMetrics> => {
        const result = await collectRouterOsMetrics(client, host.id, state);
        state.metricsCache.set(host.id, result);
        return result;
      };
      const collect = async (client: Client): Promise<CollectedMetrics> => {
        onAuthenticated?.();
        if (isKnownRouterOs(host.id)) {
          return routerOsSample(client);
        }
        const platform = await detectHostPlatform(client);
        if (platform === "other" && (await isRouterOs(client, host.id))) {
          return routerOsSample(client);
        }
        const uptime = await collectUptimeMetrics(client, platform);
        state.rateSamples.observeUptime(host.id, uptime.seconds);
        const result: CollectedMetrics = {
          cpu: await collectCpuMetrics(
            client,
            platform,
            host.id,
            state.rateSamples.cpu,
          ),
          memory: await collectMemoryMetrics(client, platform),
          swap: await collectSwapMetrics(client, platform, deps.log),
          disk: await collectDiskMetrics(
            client,
            mounts.excludedMounts,
            mounts.monitoredMounts,
            platform,
            mounts.defaultMount,
          ),
          network: await collectNetworkMetrics(
            client,
            platform,
            host.id,
            state.rateSamples.network,
          ),
          uptime,
          processes: await collectProcessesMetrics(client),
          system: await collectSystemMetrics(client, platform),
          login_stats: await optional(() => collectLoginStats(client), {
            recentLogins: [],
            failedLogins: [],
            totalLogins: 0,
            uniqueIPs: 0,
          }),
          ports: await optional(() => collectPortsMetrics(client), {
            source: "none",
            ports: [],
          }),
          firewall: await optional(
            () => collectFirewallMetrics(client, sudoPasswordOf(host)),
            {
              type: "none",
              status: "unknown",
              chains: [],
            },
          ),
          temperature: await optional(() => collectTemperatureMetrics(client), {
            source: "none",
            highestCelsius: null,
            sensors: [],
          }),
          gpu: await optional(() => collectGpuMetrics(client), {
            source: "none",
            gpus: [],
            processes: [],
          }),
        };

        const groups = (
          ["cpu", "memory", "disk", "network"] as PerformanceGroup[]
        ).filter(
          (group) =>
            !mounts.enabledWidgets || mounts.enabledWidgets.includes(group),
        );
        enrichPerformance(
          result,
          await collectPerformance(
            client,
            platform,
            host.id,
            state.rateSamples.performance,
            groups,
          ),
        );

        const extra = await collectors.run(host.id, host.userId);
        if (Object.keys(extra).length > 0) result.extra = extra;

        state.metricsCache.set(host.id, result);
        return result;
      };

      if (existing?.isConnected) {
        existing.activeOperations++;
        try {
          const result = await collect(existing.client);
          sessions.touch(key);
          return result;
        } finally {
          existing.activeOperations--;
        }
      }

      return await ssh.withConnection<CollectedMetrics, Client>(
        host,
        {
          pool: "stats",
          purpose: "metrics",
          overrides: { readyTimeout: 60000 },
        },
        collect,
      );
    } catch (error) {
      if (error instanceof Error) {
        if (error.message.includes("TOTP authentication required")) {
          throw error;
        } else if (
          error.message.includes("No password available") ||
          error.message.includes("Unsupported authentication type") ||
          error.message.includes("No SSH key available") ||
          error.message.includes("Invalid SSH key format") ||
          error.message.includes("SSH key is encrypted")
        ) {
          state.authFailures.recordFailure(host.id, "AUTH", true);
        } else if (isHostKeyVerificationError(error)) {
          state.authFailures.recordFailure(host.id, "HOST_KEY", true);
        } else if (
          error.message.includes("authentication") ||
          error.message.includes("Permission denied") ||
          error.message.includes("All configured authentication methods failed")
        ) {
          state.authFailures.recordFailure(host.id, "AUTH");
        } else if (
          error.message.includes("timeout") ||
          error.message.includes("ETIMEDOUT")
        ) {
          state.authFailures.recordFailure(host.id, "TIMEOUT");
        }
      }
      throw error;
    }
  });
}
