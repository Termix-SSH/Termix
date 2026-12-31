import type {
  TunnelConnectRequest,
  TunnelConnection,
} from "../../../types/tunnels/types";
import type { PluginHostRecord } from "@/app-api";
import { serverTunnelName } from "../../../types/tunnels/tunnel-naming";

/** Whether tunnels are turned on for a host, as its pluginSettings carry it. */
export function hostTunnelsEnabled(
  host: PluginHostRecord | null | undefined,
): boolean {
  const settings = (
    host?.pluginSettings as Record<string, Record<string, unknown>> | undefined
  )?.tunnels;
  return settings?.enableTunnel === true;
}

function tunnelMode(
  tunnel: Pick<TunnelConnection, "mode" | "tunnelType">,
): "local" | "remote" | "dynamic" {
  return tunnel.mode ?? tunnel.tunnelType ?? "local";
}

/** What POST /connect takes for a host's saved tunnel. */
export function connectRequestFor(
  host: {
    id: string | number;
    name?: string | null;
    username?: string | null;
    ip: string;
  },
  index: number,
  tunnel: TunnelConnection,
): TunnelConnectRequest {
  const mode = tunnelMode(tunnel);
  return {
    name: serverTunnelName(host, index, tunnel),
    displayName: tunnel.displayName,
    sourceHostId: Number(host.id),
    tunnelIndex: index,
    scope: tunnel.scope ?? "s2s",
    mode,
    tunnelType: mode === "remote" ? "remote" : "local",
    bindHost: tunnel.bindHost,
    targetHost: tunnel.targetHost,
    endpointHost: (tunnel.endpointHost ?? "").trim(),
    sourcePort: tunnel.sourcePort,
    endpointPort: tunnel.endpointPort ?? 0,
    listenSocket: tunnel.listenSocket,
    targetSocket: tunnel.targetSocket,
    maxRetries: tunnel.maxRetries,
    retryInterval: tunnel.retryInterval,
    autoStart: tunnel.autoStart,
  };
}
