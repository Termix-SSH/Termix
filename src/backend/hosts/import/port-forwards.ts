/** The port forwards of another app, as saved tunnels of a host. */

export interface PortForward {
  mode: "local" | "remote" | "dynamic";
  /** The port that listens. */
  port: number;
  /** Where it sends to, none for a SOCKS proxy. */
  host?: string;
  hostPort?: number;
}

const MAX_FORWARDS = 100;

function portOf(text: string): number | undefined {
  const port = Number(text);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : undefined;
}

/**
 * A forward from its two ends as text: "[address:]port" that listens and
 * "host:port" it sends to. Null for one a tunnel can't hold, like a socket.
 */
export function portForward(
  mode: PortForward["mode"],
  listen: string,
  target = "",
): PortForward | null {
  const port = portOf(/(?:^|:)(\d+)$/.exec(listen.trim())?.[1] ?? "");
  if (!port) return null;
  if (mode === "dynamic") return { mode, port };
  const [, bracketed, plain, to] =
    /^(?:\[([^\]]+)\]|([^\s:/]+))[:/](\d+)$/.exec(target.trim()) ?? [];
  const hostPort = portOf(to);
  if (!hostPort) return null;
  return { mode, port, host: bracketed ?? plain, hostPort };
}

/** "[address:]port:host:port", as ssh takes it after -L and -R. */
export function sshForward(
  mode: PortForward["mode"],
  spec: string,
): PortForward | null {
  if (mode === "dynamic") return portForward(mode, spec);
  const parts = /^(.*):((?:\[[^\]]+\]|[^:[\]]+):\d+)$/.exec(spec.trim());
  return parts ? portForward(mode, parts[1], parts[2]) : null;
}

/**
 * The tunnel settings of an imported host. None of them starts by itself and
 * each listens on this machine only.
 */
export function tunnelSettings(forwards: PortForward[]) {
  return {
    enableTunnel: true,
    tunnelConnections: forwards.slice(0, MAX_FORWARDS).map((forward) => {
      const remote = forward.mode === "remote";
      return {
        scope: "s2s",
        mode: forward.mode,
        tunnelType: remote ? "remote" : "local",
        // For a remote forward the two name each other's end.
        bindHost: remote ? forward.host : "127.0.0.1",
        endpointHost: remote ? "127.0.0.1" : (forward.host ?? ""),
        sourcePort: forward.port,
        endpointPort: forward.hostPort ?? 0,
        maxRetries: 10,
        retryInterval: 10,
        autoStart: false,
      };
    }),
  };
}
