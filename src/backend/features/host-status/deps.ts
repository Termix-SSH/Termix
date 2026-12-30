import { runAsActor } from "../../plugins/actor.js";
import { pluginEvents } from "../../plugins/events.js";
import { loadProbeTargets, probeHost } from "../../plugins/ctx-probe.js";
import { tcpPing } from "../../plugins/probe/tcp-ping.js";
import { probeAllowedHostIds } from "../../hosts/connect-policy.js";
import { hostSessionStatus } from "../../hosts/host-session-status.js";
import type { FeatureContext } from "../types.js";
import type { StatusAlerter } from "./alerts.js";
import {
  DEFAULT_STATUS_INTERVAL,
  normalizeInterval,
  type HostStatusDeps,
  type HostStatusPayload,
  type StatusTarget,
} from "./status-service.js";
import { getErrorMessage } from "../../utils/error-message.js";

const PROBE_TIMEOUT_MS = 5000;

/** The hosts a user can reach and may probe, or the named ones among them. */
export async function reachableTargets(
  userId: string,
  hostIds?: number[],
): Promise<StatusTarget[]> {
  const targets = await loadProbeTargets(userId, hostIds);
  const allowed = await probeAllowedHostIds(
    userId,
    targets.map((target) => Number(target.id)),
  );
  return targets.filter((target) => allowed.has(Number(target.id)));
}

/** Background work runs as an account only while it is still on. */
async function asUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const { createCurrentUserRepository } =
    await import("../../database/repositories/factory.js");
  const user = await createCurrentUserRepository().findById(userId);
  if (!user || user.disabledAt) {
    throw new Error(`Can't check hosts as ${userId}: the account is off`);
  }
  return runAsActor(userId, "asUser", fn);
}

function onTopic(
  topic: string,
  listener: (payload: Record<string, unknown>) => void,
): () => void {
  return pluginEvents.on(topic, (payload) =>
    listener((payload ?? {}) as Record<string, unknown>),
  );
}

/** Wires the service to core. */
export function createStatusDeps(
  ctx: FeatureContext,
  alerter: () => StatusAlerter,
): {
  deps: HostStatusDeps;
  setInterval: (seconds: number) => void;
} {
  let interval = DEFAULT_STATUS_INTERVAL;

  const deps: HostStatusDeps = {
    loadTargets: async ({ forUser, hostIds }) => {
      if (!forUser) return [];
      return asUser(forUser, () => reachableTargets(forUser, hostIds));
    },
    ping: (host, port) => tcpPing(host, port, PROBE_TIMEOUT_MS),
    // Background checks run as the host's owner, who may always connect to it.
    pingThroughJumpHosts: (target, port) =>
      asUser(target.ownerUserId, () =>
        probeHost(target.id, { port, timeoutMs: PROBE_TIMEOUT_MS }),
      ),
    hasActiveSession: (hostId) => hostSessionStatus.hasActiveSession(hostId),
    onSession: (listener) =>
      onTopic("host.session.status", ({ hostId, online }) => {
        if (typeof hostId === "number") listener(hostId, Boolean(online));
      }),
    onHostUpdated: (listener) =>
      onTopic("host.updated", ({ hostId, userId }) => {
        if (typeof hostId === "number") {
          listener(hostId, typeof userId === "string" ? userId : undefined);
        }
      }),
    onHostDeleted: (listener) =>
      onTopic("host.deleted", ({ hostId }) => {
        if (typeof hostId === "number") listener(hostId);
      }),
    readInterval: async () =>
      (await ctx.settings.get<number>("intervalSeconds")) ?? interval,
    writeInterval: async (seconds) => {
      interval = normalizeInterval(seconds);
      await ctx.settings.set("intervalSeconds", interval);
    },
    globalInterval: () => interval,
    emit: (payload: HostStatusPayload) => {
      pluginEvents.emit("host.status", payload);
      void alerter()
        .change(payload)
        .catch((error) =>
          ctx.log.warn(
            `Could not send a host status alert: ${getErrorMessage(error)}`,
          ),
        );
    },
    warn: (message, error) =>
      ctx.log.warn(
        error instanceof Error ? `${message}: ${error.message}` : message,
      ),
  };

  return {
    deps,
    setInterval: (seconds) => {
      interval = seconds;
    },
  };
}
