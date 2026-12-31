import { CONNECTION_STATES } from "./types.js";
import type { TunnelManager } from "./manager.js";
import { forwardOut } from "./ssh-primitives.js";
import { getTunnelMode, shouldEstablishDirectTunnel } from "./utils.js";
import { dialAddress, openTcp } from "./web-probe.js";

/** The listening port of a running forward. */
export interface TunnelListener {
  /** On this server, or on an SSH host. */
  on: "server" | "host";
  /** The host listening, or the one a server listener forwards through. */
  hostId: number;
  /** What to dial from the listening machine. */
  address: string;
  port: number;
}

type ManagerState = Pick<TunnelManager, "configs" | "runtimes" | "statuses">;

/**
 * Where a connected tunnel listens. Null for SOCKS and socket listeners, and
 * while it is down, when its port may belong to something else.
 */
export function tunnelListener(
  manager: ManagerState,
  name: string,
): TunnelListener | null {
  const config = manager.configs.get(name);
  const runtime = manager.runtimes.get(name);
  const status = manager.statuses.get(name)?.status;
  if (!config || !runtime || status !== CONNECTION_STATES.CONNECTED) {
    return null;
  }
  const mode = getTunnelMode(config);
  if (mode === "dynamic" || config.listenSocket || !runtime.bindPort) {
    return null;
  }
  const direct = shouldEstablishDirectTunnel(config);
  const hostId =
    !direct && mode === "remote" ? config.endpointHostId! : config.sourceHostId;
  return {
    on: direct && mode === "local" ? "server" : "host",
    hostId,
    address: dialAddress(runtime.bindHost),
    port: runtime.bindPort,
  };
}

/** A way to open a connection to a listener, for asking what it speaks. */
export function openListener(
  manager: ManagerState,
  name: string,
  listener: TunnelListener,
) {
  if (listener.on === "server") {
    return openTcp(listener.address, listener.port);
  }
  const runtime = manager.runtimes.get(name)!;
  const config = manager.configs.get(name)!;
  const client =
    listener.hostId === config.sourceHostId
      ? runtime.sourceClient
      : runtime.endpointClient!;
  return () => forwardOut(client, listener.address, listener.port);
}
