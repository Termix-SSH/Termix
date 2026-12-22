/**
 * Reachability for status providers: ctx.network.tcpProbe, ctx.network.lookup,
 * ctx.ssh.probe and ctx.hosts.probeTargets. Nothing here ever logs in to the
 * probed host.
 */

import { lookup as dnsLookup } from "node:dns/promises";
import type {
  PluginHostProbeTarget,
  PluginNetwork,
} from "@termix-ssh/plugin-sdk/backend";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import { assertCapability } from "./permissions.js";
import { getActor } from "./actor.js";
import { tcpPing } from "./probe/tcp-ping.js";
import { sharedJumpProbes } from "./probe/jump-probe-pool.js";
import { hasSshTransports } from "../hosts/connect/transport-providers.js";
import type { HostStatusTargetRow } from "../database/repositories/host-resolution-repository.js";

type AuditFn = (
  action: string,
  details: string,
  outcome: { success: boolean; errorMessage?: string },
) => Promise<void>;

const MIN_TIMEOUT_MS = 500;
const MAX_TIMEOUT_MS = 15_000;
const DEFAULT_TIMEOUT_MS = 5000;
const LOOKUP_TIMEOUT_MS = 5000;

function clampTimeout(value?: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, n));
}

function validPort(port: number): boolean {
  return Number.isInteger(port) && port > 0 && port <= 65535;
}

function parseJumpHosts(raw: string | null): Array<{ hostId: number }> {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (hop): hop is { hostId: number } =>
            !!hop && Number.isInteger((hop as { hostId?: unknown }).hostId),
        )
      : [];
  } catch {
    return [];
  }
}

function toTarget(row: HostStatusTargetRow): PluginHostProbeTarget {
  return {
    id: row.id,
    ownerUserId: row.userId,
    ip: row.ip,
    port: row.port,
    connectionType: row.connectionType || "ssh",
    jumpHosts: parseJumpHosts(row.jumpHosts),
    statusCheckEnabled: row.statusCheckEnabled !== false,
    statusCheckInterval: row.statusCheckInterval ?? null,
    ...(mayRelay(row) ? { relayed: true } : {}),
    ...(needsRoute(row) ? { routed: true } : {}),
  };
}

function hasKnockSequence(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0;
  } catch {
    return false;
  }
}

/**
 * A host reached through a SOCKS or HTTP proxy, or one that needs a port
 * knock first. A plain ping from here would say it is offline.
 */
function needsRoute(row: HostStatusTargetRow): boolean {
  return Boolean(row.useSocks5) || hasKnockSequence(row.portKnockSequence);
}

/** Opens the host's port the way a connection would, then closes it. */
async function probeRouted(
  hostId: number,
  ownerUserId: string,
  port: number,
  timeoutMs: number,
): Promise<boolean> {
  const { resolveHostById } = await import("../hosts/host-resolver.js");
  const host = await resolveHostById(hostId, ownerUserId);
  if (!host) return false;
  const sequence = host.portKnockSequence;
  if (Array.isArray(sequence) && sequence.length > 0) {
    const { performPortKnocking } =
      await import("../hosts/terminal-auth-helpers.js");
    await performPortKnocking(host.ip, sequence).catch(() => undefined);
  }
  const { getHostSocks5Config } = await import("../hosts/connect/transport.js");
  const proxy = getHostSocks5Config(host as never);
  if (!proxy) return tcpPing(host.ip, port, timeoutMs);
  const { createSocks5Connection } = await import("../utils/proxy-helper.js");
  let timer: NodeJS.Timeout | undefined;
  const opening = createSocks5Connection(host.ip, port, proxy);
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    const socket = await Promise.race([opening, timeout]);
    if (!socket) {
      // Close a socket that opens after the timeout.
      void opening.then((late) => late?.destroy()).catch(() => undefined);
      return false;
    }
    socket.destroy();
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A synced host a plugin's transport (the relay through a linked server) may
 * carry. Such hosts are checked with ctx.ssh.probe, which asks the transport,
 * instead of a ping from here.
 */
function mayRelay(row: HostStatusTargetRow): boolean {
  if (!row.syncId || row.localOnly || row.connectionOrigin === "local") {
    return false;
  }
  return hasSshTransports();
}

export function createPluginNetwork(deps: {
  manifest: PluginManifest;
  audit: AuditFn;
}): PluginNetwork {
  const { manifest, audit } = deps;
  let audited = false;
  let lookupAudited = false;
  return {
    tcpProbe: async (host, port, options) => {
      await assertCapability(
        manifest.id,
        "network:probe",
        manifest.capabilities,
        "network_tcp_probe",
      );
      if (typeof host !== "string" || !host.trim() || host.length > 255) {
        throw new Error("A host name or address is required");
      }
      if (!validPort(port))
        throw new Error("A port from 1 to 65535 is required");
      if (!audited) {
        audited = true;
        await audit("network_tcp_probe", "checked if TCP ports answer", {
          success: true,
        });
      }
      return tcpPing(host.trim(), port, clampTimeout(options?.timeoutMs));
    },
    lookup: async (host, options) => {
      await assertCapability(
        manifest.id,
        "network:probe",
        manifest.capabilities,
        "network_lookup",
      );
      const name = typeof host === "string" ? host.trim() : "";
      if (!name || name.length > 253 || /[\s/]/.test(name)) {
        throw new Error("A host name is required");
      }
      const family =
        options?.family === 4 || options?.family === 6 ? options.family : 0;
      if (!lookupAudited) {
        lookupAudited = true;
        await audit("network_lookup", "looked up host names", {
          success: true,
        });
      }
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), LOOKUP_TIMEOUT_MS);
      });
      try {
        return await Promise.race([
          dnsLookup(name, { family }).then(
            (found) => found.address,
            () => null,
          ),
          timeout,
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** The hosts the actor owns or was shared, narrowed to ones they may connect to. */
export async function loadProbeTargets(
  actor: string,
  hostIds?: number[],
): Promise<PluginHostProbeTarget[]> {
  const {
    createCurrentHostResolutionRepository,
    createCurrentRbacAccessRepository,
    createCurrentRoleRepository,
  } = await import("../database/repositories/factory.js");
  const { PermissionManager } = await import("../utils/permission-manager.js");
  const hosts = createCurrentHostResolutionRepository();

  const own = await hosts.listStatusTargets({
    userId: actor,
    hostIds,
  });
  const ownIds = new Set(own.map((row) => row.id));

  const roleIds = await createCurrentRoleRepository().listUserRoleIds(actor);
  const entries =
    await createCurrentRbacAccessRepository().listVisibleHostAccessEntries(
      actor,
      roleIds,
    );
  let sharedIds = [...new Set(entries.map((entry) => entry.hostId))].filter(
    (id) => !ownIds.has(id) && (!hostIds || hostIds.includes(id)),
  );
  if (sharedIds.length > 0) {
    const allowed =
      await PermissionManager.getInstance().filterAccessibleHostIds(
        actor,
        sharedIds,
      );
    sharedIds = sharedIds.filter((id) => allowed.has(id));
  }
  const shared =
    sharedIds.length > 0
      ? await hosts.listStatusTargets({ hostIds: sharedIds })
      : [];
  return [...own, ...shared].map(toTarget);
}

export async function probeHost(
  hostId: number,
  options?: { port?: number; timeoutMs?: number },
): Promise<boolean> {
  const actor = getActor();
  if (actor) {
    const { PermissionManager } =
      await import("../utils/permission-manager.js");
    const access = await PermissionManager.getInstance().canAccessHost(
      actor,
      hostId,
      "connect",
    );
    if (!access.hasAccess) return false;
  }
  const { createCurrentHostResolutionRepository } =
    await import("../database/repositories/factory.js");
  const [row] = await createCurrentHostResolutionRepository().listStatusTargets(
    { hostIds: [hostId] },
  );
  if (!row) return false;
  const target = toTarget(row);
  const port = options?.port ?? target.port;
  if (!validPort(port)) throw new Error("A port from 1 to 65535 is required");
  const timeout = clampTimeout(options?.timeoutMs);
  // A relay through a linked server only carries the SSH port.
  if (port === target.port && row.syncId) {
    const { probeProvidedTransport } =
      await import("../hosts/connect/transport-providers.js");
    const relayed = await probeProvidedTransport(
      {
        id: row.id,
        ip: row.ip,
        port: row.port,
        userId: row.userId,
        syncId: row.syncId,
        connectionOrigin:
          row.connectionOrigin === "local" || row.connectionOrigin === "remote"
            ? row.connectionOrigin
            : null,
        localOnly: Boolean(row.localOnly),
      },
      timeout,
    );
    if (relayed !== null) return relayed;
  }
  if (target.jumpHosts.length === 0 && needsRoute(row)) {
    return probeRouted(row.id, actor ?? row.userId, port, timeout);
  }
  return target.jumpHosts.length > 0
    ? sharedJumpProbes.ping(
        target.jumpHosts,
        target.ownerUserId,
        target.ip,
        port,
        timeout,
      )
    : tcpPing(target.ip, port, timeout);
}
