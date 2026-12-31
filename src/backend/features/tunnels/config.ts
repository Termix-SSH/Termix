import type { PluginHostSummary } from "../../plugins/sdk/backend.js";
import type {
  TunnelConfig,
  TunnelConnectRequest,
  TunnelConnection,
} from "./types.js";
import type { SavedTunnelStore } from "./saved-store.js";
import { serverTunnelName } from "../../../types/tunnels/tunnel-naming.js";
import { socketOf } from "../../../types/tunnels/sockets.js";
import {
  findHostByTunnelEndpoint,
  getTunnelMode,
  isSingleHostTunnel,
  parseTunnelName,
} from "./utils.js";
import type { FeatureContext } from "../types.js";

export function hostLabel(host: {
  name?: string | null;
  username: string;
  ip: string;
}): string {
  return host.name || `${host.username}@${host.ip}`;
}

/** The name a host's saved tunnel runs under. */
function savedTunnelName(
  host: PluginHostSummary,
  index: number,
  connection: Pick<
    TunnelConnection,
    "sourcePort" | "endpointHost" | "endpointPort"
  >,
): string {
  return serverTunnelName(host, index, connection);
}

/**
 * Builds the runtime config for a tunnel from what the client or a host's
 * saved list says about it. Credentials are never part of it: both legs
 * resolve theirs through ctx.ssh as `userId`.
 */
export function buildTunnelConfig(
  host: PluginHostSummary,
  request: Omit<TunnelConnectRequest, "sourceHostId">,
  userId: string,
): TunnelConfig {
  const mode = getTunnelMode(request);
  return {
    name: request.name,
    displayName: String(request.displayName ?? "")
      .trim()
      .slice(0, 100),
    scope: request.scope || "s2s",
    mode,
    tunnelType: request.tunnelType || (mode === "remote" ? "remote" : "local"),
    bindHost: request.bindHost,
    targetHost: request.targetHost,
    sourceHostId: host.id,
    tunnelIndex: request.tunnelIndex,
    requestingUserId: userId,
    hostName: hostLabel(host),
    sourceIP: host.ip,
    sourceSSHPort: host.port,
    sourceUsername: host.username,
    endpointHost: (request.endpointHost ?? "").trim(),
    sourcePort: Number(request.sourcePort),
    endpointPort: Number(request.endpointPort),
    listenSocket: socketOf(request.listenSocket),
    targetSocket: socketOf(request.targetSocket),
    maxRetries: Number(request.maxRetries) || 3,
    retryInterval: (Number(request.retryInterval) || 5) * 1000,
    autoStart: Boolean(request.autoStart),
  };
}

export function connectionToRequest(
  host: PluginHostSummary,
  index: number,
  connection: TunnelConnection,
): Omit<TunnelConnectRequest, "sourceHostId"> {
  return {
    name: savedTunnelName(host, index, connection),
    displayName: connection.displayName,
    tunnelIndex: index,
    scope: connection.scope || "s2s",
    mode: connection.mode,
    tunnelType: connection.tunnelType,
    bindHost: connection.bindHost,
    targetHost: connection.targetHost,
    endpointHost: connection.endpointHost,
    sourcePort: connection.sourcePort,
    endpointPort: connection.endpointPort,
    listenSocket: connection.listenSocket,
    targetSocket: connection.targetSocket,
    maxRetries: connection.maxRetries,
    retryInterval: connection.retryInterval,
    autoStart: connection.autoStart,
  };
}

/**
 * Apps from before socket tunnels send no socket fields, so those come from
 * the saved tunnel the request names.
 */
export function withSavedSockets(
  host: PluginHostSummary,
  request: TunnelConnectRequest,
  saved: TunnelConnection | undefined,
): TunnelConnectRequest {
  if (
    !saved ||
    request.listenSocket !== undefined ||
    request.targetSocket !== undefined ||
    savedTunnelName(host, request.tunnelIndex, saved) !== request.name
  ) {
    return request;
  }
  return {
    ...request,
    listenSocket: saved.listenSocket,
    targetSocket: saved.targetSocket,
  };
}

/**
 * Fills in the endpoint leg from the user's own host list. A local or
 * dynamic tunnel whose endpoint is not a saved host just forwards to that
 * address through the source; a remote tunnel needs a real SSH host there.
 * Must run as the tunnel's user.
 */
export async function resolveEndpoint(
  ctx: FeatureContext,
  config: TunnelConfig,
): Promise<TunnelConfig> {
  if (isSingleHostTunnel(config)) return config;

  const hosts = await ctx.hosts.list();
  // A local forward to a plain address is just a TCP target, even when a saved
  // host has that address; it becomes a host hop only when picked by name.
  // Matching the address moved the listener off this machine.
  const endpoint = findHostByTunnelEndpoint(hosts, config.endpointHost, {
    byAddress: getTunnelMode(config) === "remote",
  });

  if (!endpoint) {
    if (getTunnelMode(config) === "remote") {
      throw new Error(
        `Endpoint host '${config.endpointHost}' not found in database`,
      );
    }
    return { ...config, endpointIP: config.endpointIP || config.endpointHost };
  }

  const access = await ctx.hosts.checkAccess(endpoint.id, "connect");
  if (!access.hasAccess) throw new Error("Endpoint host not found");

  return {
    ...config,
    endpointHostId: endpoint.id,
    endpointIP: endpoint.ip,
    endpointSSHPort: endpoint.port,
    endpointUsername: endpoint.username,
  };
}

/**
 * The saved tunnel a name points at, for starting one by name alone
 * (automations). Must run as the user it is for.
 */
export async function findSavedTunnel(
  ctx: FeatureContext,
  store: SavedTunnelStore,
  name: string,
): Promise<{
  host: PluginHostSummary;
  index: number;
  connection: TunnelConnection;
} | null> {
  const parsed = parseTunnelName(name);
  if (parsed.isLegacyFormat || parsed.hostId === undefined) return null;
  const index = parsed.tunnelIndex ?? -1;

  const host = await ctx.hosts.get(parsed.hostId);
  if (!host) return null;
  if (!(await ctx.settings.getHost<boolean>(host.id, "enableTunnel"))) {
    return null;
  }

  const connection = (await store.get(host.id))?.connections[index];
  if (!connection) return null;
  if (savedTunnelName(host, index, connection) !== name) return null;
  return { host, index, connection };
}
