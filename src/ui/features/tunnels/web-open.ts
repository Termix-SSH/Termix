import type { PluginHostRecord } from "@/app-api";
import { getTunnelMode } from "./c2s-tunnel-config-utils";
import { endpointHostOf, type TunnelRow } from "./tunnel-model";

export type WebScheme = "http" | "https";

/** The port a running forward listens on, and on which machine. */
export interface WebListener {
  on: "computer" | "server" | "host";
  /** The listening host, or the one a server listener goes through. */
  host: PluginHostRecord | null;
  address: string;
  port: number;
}

/** Null for SOCKS and sockets, which are no web port to open. */
export function webListener(
  row: Pick<TunnelRow, "place" | "tunnel" | "host" | "hostId">,
  hosts: PluginHostRecord[],
): WebListener | null {
  const { tunnel } = row;
  const mode = getTunnelMode(tunnel);
  if (mode === "dynamic" || tunnel.listenSocket || tunnel.targetSocket) {
    return null;
  }
  const listen = (
    address: string | undefined,
    port: number,
    on: WebListener["on"],
    host: PluginHostRecord | null,
  ): WebListener => ({
    on,
    host,
    address: address?.trim() || "127.0.0.1",
    port: Number(port),
  });

  if (row.place === "client") {
    return mode === "remote"
      ? listen(tunnel.remoteAddress, tunnel.sourcePort, "host", row.host)
      : listen(tunnel.localAddress, tunnel.sourcePort, "computer", row.host);
  }

  const named = endpointHostOf(tunnel, hosts);
  const other =
    named && String(named.id) !== String(row.hostId) ? named : undefined;
  if (mode === "remote") {
    if (other) {
      return listen(tunnel.bindHost, tunnel.endpointPort, "host", other);
    }
    // Naming the host itself means its loopback.
    return listen(
      named ? "" : tunnel.endpointHost,
      tunnel.sourcePort,
      "host",
      row.host,
    );
  }
  return listen(
    tunnel.bindHost,
    tunnel.sourcePort,
    other ? "host" : "server",
    row.host,
  );
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const WILDCARD = new Set(["0.0.0.0", "::", "*"]);

/**
 * The address a browser can open a listener at, or null when its bind address
 * keeps it on a machine the browser is not on.
 */
export function directWebUrl(
  listener: WebListener,
  scheme: WebScheme,
  serverName: string,
): string | null {
  const { on, address, port } = listener;
  let name: string | null = address;
  if (on === "computer") {
    if (LOOPBACK.has(address) || WILDCARD.has(address)) name = "localhost";
  } else if (on === "server") {
    if (WILDCARD.has(address)) name = serverName;
    else if (LOOPBACK.has(address)) {
      name = LOOPBACK.has(serverName) ? serverName : null;
    }
  } else if (WILDCARD.has(address)) {
    name = listener.host?.ip ?? null;
  } else if (LOOPBACK.has(address)) {
    name = null;
  }
  if (!name) return null;
  if (name.includes(":") && !name.startsWith("[")) name = `[${name}]`;
  return `${scheme}://${name}:${port}/`;
}
