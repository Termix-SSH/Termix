import { shareAllows } from "@/hosts/editor/host-permissions";
import type { StatusTone } from "@/components/status-tone";
import type { PluginHostRecord } from "@/app-api";
import type {
  TunnelConnection,
  TunnelStatus,
} from "../../../types/tunnels/types";
import {
  clientTunnelName,
  serverTunnelName,
} from "../../../types/tunnels/tunnel-naming";
import { getTunnelMode, type ClientTunnel } from "./c2s-tunnel-config-utils";

/** Where a tunnel runs: on the Termix server, or in this desktop app. */
export type TunnelPlace = "server" | "client";

export type TunnelState =
  "CONNECTED" | "CONNECTING" | "ERROR" | "WAITING" | "DISCONNECTED";

/** One line of the tunnels table. */
export interface TunnelRow {
  /** The name the runtime tracks the tunnel by. */
  key: string;
  place: TunnelPlace;
  tunnel: TunnelConnection;
  /** Position in its host's list (server) or in the desktop list (client). */
  index: number;
  /** The host the tunnel goes through. */
  host: PluginHostRecord | null;
  hostId: number | null;
}

export function tunnelState(status: TunnelStatus | undefined): TunnelState {
  const value = status?.status?.toUpperCase();
  if (value === "CONNECTED") return "CONNECTED";
  if (
    value === "CONNECTING" ||
    value === "VERIFYING" ||
    value === "DISCONNECTING"
  )
    return "CONNECTING";
  if (value === "FAILED" || value === "ERROR") return "ERROR";
  if (value === "RETRYING" || value === "WAITING" || value === "UNSTABLE")
    return "WAITING";
  return "DISCONNECTED";
}

export const STATE_TEXT_KEYS: Record<TunnelState, string> = {
  CONNECTED: "tunnels.connected",
  CONNECTING: "tunnels.connecting",
  ERROR: "tunnels.error",
  WAITING: "tunnels.waiting",
  DISCONNECTED: "tunnels.disconnected",
};

export const STATE_TONES: Record<TunnelState, StatusTone> = {
  CONNECTED: "ok",
  CONNECTING: "info",
  ERROR: "bad",
  WAITING: "warn",
  DISCONNECTED: "idle",
};

/** Running or on its way up, so the row offers Stop. */
export function isActive(state: TunnelState): boolean {
  return state === "CONNECTED" || state === "CONNECTING" || state === "WAITING";
}

/** A tunnel in the browser is your own, one on a host needs edit access there. */
export function canChangeTunnel(row: TunnelRow): boolean {
  return (
    row.place === "client" || (!!row.host && shareAllows(row.host, "edit"))
  );
}

export function serverRows(
  hosts: PluginHostRecord[],
  saved: Map<number, TunnelConnection[]>,
): TunnelRow[] {
  return hosts.flatMap((host) =>
    (saved.get(Number(host.id)) ?? []).map((tunnel, index) => ({
      key: serverTunnelName(host, index, tunnel),
      place: "server" as const,
      tunnel,
      index,
      host,
      hostId: Number(host.id),
    })),
  );
}

export function clientRows(
  tunnels: ClientTunnel[],
  hosts: PluginHostRecord[],
): TunnelRow[] {
  return tunnels.map((tunnel, index) => {
    const host =
      hosts.find(
        (candidate) =>
          (tunnel.sourceHostSyncId &&
            candidate.syncId === tunnel.sourceHostSyncId) ||
          Number(candidate.id) === tunnel.sourceHostId,
      ) ?? null;
    return {
      key: clientTunnelName(tunnel, index),
      place: "client" as const,
      tunnel,
      index,
      host,
      hostId: tunnel.sourceHostId ?? null,
    };
  });
}

function hostLabel(host: PluginHostRecord | null, fallback?: string): string {
  return host?.name || host?.ip || fallback || "?";
}

function address(value: string | undefined | null): string {
  return value?.trim() || "127.0.0.1";
}

function isLocalName(value: string | undefined | null): boolean {
  const text = value?.trim() ?? "";
  return !text || text === "localhost" || text === "127.0.0.1";
}

/** A saved host a server tunnel's endpoint points at, like the backend finds it. */
export function endpointHostOf(
  tunnel: TunnelConnection,
  hosts: PluginHostRecord[],
): PluginHostRecord | undefined {
  const value = tunnel.endpointHost?.trim();
  if (!value) return undefined;
  const byAddress = getTunnelMode(tunnel) === "remote";
  return hosts.find((host) => {
    const userAtIp = host.username ? `${host.username}@${host.ip}` : "";
    return (
      String(host.id) === value ||
      host.name === value ||
      (byAddress && (host.ip === value || userAtIp === value))
    );
  });
}

/** What the sentence says. Places are a host name or a key for "here". */
export interface TunnelEnds {
  kind: "forward" | "socks";
  from: string;
  fromPlace: string;
  to?: string;
  toPlace?: string;
  through?: string;
}

const SERVER_PLACE = "@server";
const CLIENT_PLACE = "@client";

/**
 * Where a tunnel listens and where it sends to, worked out the same way the
 * server and desktop runtimes do it.
 */
export function tunnelEnds(
  row: Pick<TunnelRow, "place" | "tunnel" | "host" | "hostId">,
  hosts: PluginHostRecord[],
): TunnelEnds {
  const ends = portEnds(row, hosts);
  const { listenSocket, targetSocket } = row.tunnel;
  if (listenSocket) ends.from = listenSocket;
  if (targetSocket && ends.kind === "forward") ends.to = targetSocket;
  return ends;
}

function portEnds(
  row: Pick<TunnelRow, "place" | "tunnel" | "host" | "hostId">,
  hosts: PluginHostRecord[],
): TunnelEnds {
  const { tunnel } = row;
  const mode = getTunnelMode(tunnel);
  const via = hostLabel(row.host, tunnel.sourceHostName);

  if (row.place === "client") {
    if (mode === "dynamic")
      return {
        kind: "socks",
        from: `${address(tunnel.localAddress)}:${tunnel.sourcePort}`,
        fromPlace: CLIENT_PLACE,
        through: via,
      };
    if (mode === "remote")
      return {
        kind: "forward",
        from: `${address(tunnel.remoteAddress)}:${tunnel.sourcePort}`,
        fromPlace: via,
        to: `${address(tunnel.localAddress)}:${tunnel.endpointPort}`,
        toPlace: CLIENT_PLACE,
      };
    return {
      kind: "forward",
      from: `${address(tunnel.localAddress)}:${tunnel.sourcePort}`,
      fromPlace: CLIENT_PLACE,
      to: `${address(tunnel.remoteAddress)}:${tunnel.endpointPort}`,
      through: via,
    };
  }

  const bind = address(tunnel.bindHost);
  const endpoint = endpointHostOf(tunnel, hosts);
  const sameHost =
    isLocalName(tunnel.endpointHost) ||
    (endpoint !== undefined && String(endpoint.id) === String(row.hostId));
  const other = !sameHost && endpoint ? hostLabel(endpoint) : null;

  if (mode === "dynamic") {
    return other
      ? {
          kind: "socks",
          from: `${bind}:${tunnel.sourcePort}`,
          fromPlace: via,
          through: other,
        }
      : {
          kind: "socks",
          from: `${bind}:${tunnel.sourcePort}`,
          fromPlace: SERVER_PLACE,
          through: via,
        };
  }
  if (mode === "remote") {
    return other
      ? {
          kind: "forward",
          from: `${bind}:${tunnel.endpointPort}`,
          fromPlace: other,
          to: `127.0.0.1:${tunnel.sourcePort}`,
          toPlace: via,
        }
      : {
          kind: "forward",
          from: `${address(sameHost && endpoint ? "" : tunnel.endpointHost)}:${tunnel.sourcePort}`,
          fromPlace: via,
          to: `${bind}:${tunnel.endpointPort}`,
          toPlace: SERVER_PLACE,
        };
  }
  if (other)
    return {
      kind: "forward",
      from: `${bind}:${tunnel.sourcePort}`,
      fromPlace: via,
      to: `127.0.0.1:${tunnel.endpointPort}`,
      toPlace: other,
    };
  if (sameHost)
    return {
      kind: "forward",
      from: `${bind}:${tunnel.sourcePort}`,
      fromPlace: SERVER_PLACE,
      to: `127.0.0.1:${tunnel.endpointPort}`,
      toPlace: via,
    };
  return {
    kind: "forward",
    from: `${bind}:${tunnel.sourcePort}`,
    fromPlace: SERVER_PLACE,
    to: `${tunnel.endpointHost?.trim()}:${tunnel.endpointPort}`,
    through: via,
  };
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

export function placeText(place: string, t: Translate): string {
  if (place === SERVER_PLACE) return t("screen.onServer");
  if (place === CLIENT_PLACE) return t("screen.onComputer");
  return place;
}

/** The plain sentence, like "localhost:8080 on this computer goes to db:5432 through web1." */
export function tunnelSentence(ends: TunnelEnds, t: Translate): string {
  const from = ends.from;
  const fromPlace = placeText(ends.fromPlace, t);
  if (ends.kind === "socks")
    return t("screen.sentenceSocks", {
      from,
      fromPlace,
      through: ends.through,
    });
  if (ends.through)
    return t("screen.sentenceThrough", {
      from,
      fromPlace,
      to: ends.to,
      through: ends.through,
    });
  return t("screen.sentenceTo", {
    from,
    fromPlace,
    to: ends.to,
    toPlace: placeText(ends.toPlace ?? "", t),
  });
}

/** The name shown for a tunnel: its own name, or its ports. */
export function tunnelTitle(
  tunnel: TunnelConnection,
  ends: TunnelEnds,
): string {
  const name = tunnel.displayName?.trim();
  if (name) return name;
  return ends.to ? `${ends.from} > ${ends.to}` : ends.from;
}

function isValidIPv4(value: string): boolean {
  const parts = value.split(".");
  return (
    parts.length === 4 &&
    parts.every((part) => /^\d+$/.test(part) && Number(part) <= 255)
  );
}

export function isValidPort(value: unknown): boolean {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

/** The first problem with a desktop tunnel list, as a key and values, or null. */
export function clientTunnelProblem(
  tunnels: ClientTunnel[],
): { key: string; values?: Record<string, unknown> } | null {
  const listeners = new Set<string>();
  for (const tunnel of tunnels) {
    const mode = getTunnelMode(tunnel);
    const local = address(tunnel.localAddress);
    const remote = address(tunnel.remoteAddress);
    if (!isValidIPv4(local))
      return {
        key:
          mode === "remote"
            ? "tunnels.invalidLocalTargetIp"
            : "tunnels.invalidBindIp",
      };
    if (!tunnel.listenSocket && !isValidPort(tunnel.sourcePort))
      return {
        key:
          mode === "remote"
            ? "tunnels.invalidRemotePort"
            : "tunnels.invalidLocalPort",
      };
    if (
      mode !== "dynamic" &&
      !tunnel.targetSocket &&
      !isValidPort(tunnel.endpointPort)
    )
      return {
        key:
          mode === "remote"
            ? "tunnels.invalidLocalTargetPort"
            : "tunnels.invalidEndpointPort",
      };
    if (!tunnel.sourceHostId) return { key: "tunnels.endpointSshHostRequired" };
    if (tunnel.autoStart) {
      const here =
        tunnel.listenSocket ??
        `${mode === "remote" ? remote : local}:${tunnel.sourcePort}`;
      const bind =
        mode === "remote"
          ? `${tunnel.sourceHostName || tunnel.sourceHostId}:${here}`
          : here;
      if (listeners.has(bind))
        return { key: "tunnels.duplicateAutoStartBind", values: { bind } };
      listeners.add(bind);
    }
  }
  return null;
}
