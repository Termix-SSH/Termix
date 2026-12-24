import type { PluginHostRecord } from "@/app-api";
import type {
  TunnelConnection,
  TunnelMode,
} from "../../../types/tunnels/types";
import { isSocketPath } from "../../../types/tunnels/sockets";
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
  /** Null when that end is a port, else the socket path, maybe empty. */
  listenSocket: string | null;
  sendSocket: string | null;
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
    listenSocket: tunnel.listenSocket ?? null,
    sendSocket: tunnel.targetSocket ?? null,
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
    listenSocket: null,
    sendSocket: null,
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
  // SOCKS has no fixed ends, so it takes no socket.
  const socks = draft.mode === "dynamic";
  const listenSocket = socks ? undefined : draft.listenSocket?.trim();
  const targetSocket = socks ? undefined : draft.sendSocket?.trim();
  const common = {
    mode: draft.mode,
    tunnelType: remote ? ("remote" as const) : ("local" as const),
    sourcePort: listenSocket === undefined ? Number(draft.listenPort) : 0,
    endpointPort:
      targetSocket !== undefined
        ? 0
        : draft.mode === "dynamic" && !draft.sendPort
          ? (original?.endpointPort ?? 0)
          : Number(draft.sendPort),
    listenSocket: listenSocket || undefined,
    targetSocket: targetSocket || undefined,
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
    if (!next.listenSocket) delete next.listenSocket;
    if (!next.targetSocket) delete next.targetSocket;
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

/**
 * Which ends may be a socket. A socket on an SSH host or on this desktop is
 * fine; one on the Termix server never is.
 */
export function socketEnds(
  draft: Pick<TunnelDraft, "place" | "mode" | "sendHost" | "listenAddress">,
  hostId: string,
  hosts: PluginHostRecord[],
): { listen: boolean; send: boolean } {
  if (draft.mode === "dynamic") return { listen: false, send: false };
  if (draft.place === "client") return { listen: true, send: true };
  const remote = draft.mode === "remote";
  const far = (remote ? draft.listenAddress : draft.sendHost).trim();
  const named = far
    ? endpointHostOf(
        { endpointHost: far, mode: draft.mode } as TunnelConnection,
        hosts,
      )
    : undefined;
  // Between two hosts, both ends are SSH hosts.
  if (named && String(named.id) !== hostId) {
    return { listen: true, send: true };
  }
  return { listen: remote, send: !remote };
}

/** Where the desktop app makes its own sockets. */
export const LOCAL_SOCKET_FOLDER = "~/.termix/sockets";

/** The first thing to fix before saving, as a key, or null. */
export function draftProblem(
  draft: TunnelDraft,
  hosts: PluginHostRecord[],
): string | null {
  if (draft.hostId === NO_HOST) return "screen.hostRequired";
  const sockets = socketEnds(draft, draft.hostId, hosts);
  const remote = draft.mode === "remote";
  const client = draft.place === "client";
  if (draft.listenSocket !== null && draft.mode !== "dynamic") {
    if (!sockets.listen) return "screen.socketNotOnServer";
    // The desktop takes a name inside its own folder.
    const ownFolder = client && !remote;
    const path = draft.listenSocket.trim();
    if (ownFolder ? !path : !isSocketPath(path)) return "screen.invalidSocket";
  } else if (!isValidPort(draft.listenPort)) return "screen.invalidPort";
  if (draft.sendSocket !== null && draft.mode !== "dynamic") {
    if (!sockets.send) return "screen.socketNotOnServer";
    if (!isSocketPath(draft.sendSocket.trim())) return "screen.invalidSocket";
  } else if (draft.mode !== "dynamic" && !isValidPort(draft.sendPort))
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
