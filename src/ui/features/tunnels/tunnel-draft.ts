import type { PluginHostRecord } from "@/app-api";
import type {
  TunnelConnection,
  TunnelMode,
} from "../../../types/tunnels/types";
import {
  getTunnelMode,
  normalizeClientTunnel,
  type ClientTunnel,
} from "./c2s-tunnel-config-utils";
import {
  endpointHostOf,
  isValidPort,
  type TunnelPlace,
  type TunnelRow,
} from "./tunnel-model";

export const NO_HOST = "none";

/**
 * The four address fields, the same for every kind: where the tunnel
 * listens and where it sends to. Each kind stores them in its own fields.
 */
export interface TunnelDraft {
  place: TunnelPlace;
  hostId: string;
  mode: TunnelMode;
  name: string;
  listenAddress: string;
  listenPort: string;
  sendHost: string;
  sendPort: string;
  autoStart: boolean;
  maxRetries: string;
  retryInterval: string;
}

export function draftFrom(row: TunnelRow): TunnelDraft {
  const { tunnel } = row;
  const mode = getTunnelMode(tunnel);
  const remote = mode === "remote";
  const client = row.place === "client";
  const near = client ? tunnel.localAddress : tunnel.bindHost;
  const far = client ? tunnel.remoteAddress : tunnel.endpointHost;
  return {
    place: row.place,
    hostId: row.hostId ? String(row.hostId) : NO_HOST,
    mode,
    name: tunnel.displayName ?? "",
    listenAddress: (remote ? far : near) ?? "",
    listenPort: String(tunnel.sourcePort ?? ""),
    sendHost: (remote ? near : far) ?? "",
    sendPort: String(tunnel.endpointPort ?? ""),
    autoStart: tunnel.autoStart === true,
    maxRetries: String(tunnel.maxRetries ?? 3),
    retryInterval: String(tunnel.retryInterval ?? 10),
  };
}

export function newDraft(place: TunnelPlace, hostId: string): TunnelDraft {
  return {
    place,
    hostId,
    mode: "local",
    name: "",
    listenAddress: place === "server" ? "127.0.0.1" : "",
    listenPort: "8080",
    sendHost: "",
    sendPort: place === "server" ? "80" : "22",
    autoStart: false,
    maxRetries: "3",
    retryInterval: "10",
  };
}

/** The saved tunnel a draft makes, keeping fields the form doesn't show. */
export function tunnelFrom(
  draft: TunnelDraft,
  original: TunnelConnection | null,
  host: PluginHostRecord | null,
): TunnelConnection {
  const remote = draft.mode === "remote";
  const near = (remote ? draft.sendHost : draft.listenAddress).trim();
  const far = (remote ? draft.listenAddress : draft.sendHost).trim();
  const common = {
    mode: draft.mode,
    tunnelType: remote ? ("remote" as const) : ("local" as const),
    sourcePort: Number(draft.listenPort),
    endpointPort:
      draft.mode === "dynamic" && !draft.sendPort
        ? (original?.endpointPort ?? 0)
        : Number(draft.sendPort),
    maxRetries: Number(draft.maxRetries) || 0,
    retryInterval: Number(draft.retryInterval) || 0,
    autoStart: draft.autoStart,
    displayName: draft.name.trim() || undefined,
  };
  if (draft.place === "server") {
    const next: TunnelConnection = {
      ...(original ?? {}),
      ...common,
      scope: "s2s",
      bindHost: near,
      endpointHost: far,
    };
    if (!next.displayName) delete next.displayName;
    return next;
  }
  return normalizeClientTunnel({
    ...((original ?? {}) as Partial<ClientTunnel>),
    ...common,
    localAddress: near,
    remoteAddress: far,
    bindHost: near,
    targetHost: far,
    sourceHostId: host ? Number(host.id) : undefined,
    sourceHostSyncId: (host?.syncId as string | undefined) ?? undefined,
    sourceHostName: host?.name,
    endpointHost: host?.name ?? "",
    displayName: draft.name.trim(),
  });
}

/** The first thing to fix before saving, as a key, or null. */
export function draftProblem(
  draft: TunnelDraft,
  hosts: PluginHostRecord[],
): string | null {
  if (draft.hostId === NO_HOST) return "screen.hostRequired";
  if (!isValidPort(draft.listenPort)) return "screen.invalidPort";
  if (draft.mode !== "dynamic" && !isValidPort(draft.sendPort))
    return "screen.invalidPort";
  if (draft.place === "server" && draft.mode === "remote") {
    const value = draft.listenAddress.trim();
    const local = !value || value === "localhost" || value === "127.0.0.1";
    if (
      !local &&
      !endpointHostOf({ endpointHost: value, mode: "remote" } as never, hosts)
    )
      return "screen.remoteNeedsHost";
  }
  return null;
}
