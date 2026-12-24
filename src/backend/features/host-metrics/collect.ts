import type { ServerMetrics } from "../../../types/host-metrics/metrics.js";
import type { Client } from "ssh2";
import { detectHostPlatform } from "../../hosts/commands.js";
import {
  collectBsd,
  collectUnix,
  collectWindows,
  readSample,
  type Collected,
  type CollectorTarget,
} from "./widgets/index.js";
import type { MetricsNeeds } from "./widgets/facts.js";
import {
  sudoPasswordOf,
  supportsMetrics,
  type MetricsHost,
} from "./helpers.js";
import { sessionKey, type MetricsSessions } from "./sessions.js";
import type { MetricsState } from "./state.js";
import type { CollectorRegistry } from "./collectors.js";
import { type FeatureLogger } from "../shared/logger.js";
import {
  collectRouterOsMetrics,
  isKnownRouterOs,
  isRouterOs,
} from "./routeros.js";
import type { FeatureSsh } from "../ssh.js";

export function isHostKeyVerificationError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message.includes("Host denied (verification failed)") ||
      error.message.includes("Host key changed") ||
      // What core says since 26.11.2.
      /host's key (is not trusted yet|has changed)/i.test(error.message))
  );
}

export type CollectedMetrics = Omit<Collected, "swap"> & {
  cpu: ServerMetrics["cpu"];
  memory: ServerMetrics["memory"];
  swap?: ServerMetrics["swap"];
  disk: ServerMetrics["disk"];
  network: ServerMetrics["network"];
  /** Results from other plugins' collectors, by collector id. */
  extra?: Record<string, unknown>;
};

export interface CollectDeps {
  log: FeatureLogger;
  ssh: FeatureSsh;
  state: MetricsState;
  sessions: MetricsSessions;
  collectors: CollectorRegistry;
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
  needs: MetricsNeeds = null,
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

  return state.requestQueue.queueRequest(host.id, async () => {
    const existing = sessions.get(key);

    try {
      const collect = async (client: Client): Promise<CollectedMetrics> => {
        if (isKnownRouterOs(host.id)) {
          return collectRouterOsMetrics(client, host.id, state);
        }
        const target: CollectorTarget = {
          client,
          hostId: host.id,
          needs,
          groups: (["cpu", "memory", "disk", "network"] as const).filter(
            (group) =>
              !mounts.enabledWidgets || mounts.enabledWidgets.includes(group),
          ),
          sudoPassword: sudoPasswordOf(host),
          state,
          excludedMounts: mounts.excludedMounts,
          monitoredMounts: mounts.monitoredMounts,
          defaultMount: mounts.defaultMount,
        };
        const facts = state.facts.get(host.id);
        let result: CollectedMetrics | null = facts.platform
          ? null
          : await collectUnix(target);
        if (!result) {
          const platform = facts.platform ?? (await detectHostPlatform(client));
          if (platform === "other" && (await isRouterOs(client, host.id))) {
            return collectRouterOsMetrics(client, host.id, state);
          }
          if (platform === "windows") {
            facts.platform = platform;
            result = await collectWindows(target);
          } else if (platform === "darwin" || platform === "freebsd") {
            facts.platform = platform;
            result = await collectBsd(target, platform);
          } else {
            // Nothing to run, so every card is empty.
            result = readSample(target, {});
          }
        }

        const extra = await collectors.run(host.id, host.userId);
        if (Object.keys(extra).length > 0) result.extra = extra;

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

      return await ssh.withConnection(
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
