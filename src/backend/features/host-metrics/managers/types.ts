import type { Client } from "ssh2";
import type { RequestHandler } from "express";
import type { PluginHostShareLevel } from "../../../plugins/sdk/backend.js";
import type { FeatureContext } from "../../types.js";
import type { HostMetricsRepository } from "../repository.js";
import { type FeatureLogger } from "../../shared/logger.js";
import type { HealthRecorder } from "./health-types.js";

/** Minimal host shape managers need (includes the decrypted sudo password). */
export interface ManagerHost {
  id: number;
  userId: string;
  /** The user making the request, who may not own the host. */
  actorId: string;
  sudoPassword?: string;
  enableDocker?: boolean;
}

/**
 * Runs `fn` against a pooled SSH connection for the host, after verifying the
 * acting user has at least `level` access. Resolves the host (with
 * sudoPassword) so managers can elevate. Rejects with an access error if not
 * permitted.
 */
export type RunOnHost = <T>(
  hostId: number,
  level: PluginHostShareLevel,
  fn: (client: Client, host: ManagerHost) => Promise<T>,
) => Promise<T>;

export interface HealthCheckEvent {
  hostId: number;
  userId: string;
  checkId: string;
  ok: boolean;
  detail?: string;
}

export interface ManagerRoutesDeps {
  validateHostId: RequestHandler;
  runOnHost: RunOnHost;
  /** Runs one of this plugin's actions through the gate, for run history. */
  runAction: FeatureContext["operations"]["run"];
  /** Throws unless the acting user has `level` access, without borrowing a connection. */
  assertAccess: (
    hostId: number,
    level: PluginHostShareLevel,
  ) => Promise<unknown>;
  log: FeatureLogger;
  repository: HostMetricsRepository;
  recordHealth: HealthRecorder;
  /** Registers a cleanup run when the plugin deactivates. */
  onDispose?: (fn: () => void) => void;
  /** Live-update policy for a host. Disabled by the admin or by the host's metricsEnabled. */
  liveConfig: (
    hostId: number,
  ) => Promise<{ enabled: boolean; minSeconds: number }>;
}
