import type { Client, ClientChannel } from "ssh2";
import type { Duplex } from "node:stream";
import type { FeatureLog } from "../types.js";
import { getErrorMessage } from "../../utils/error-message.js";

// Plain ssh2 channel operations on a client that already came from ctx.ssh.

export function forwardOut(
  client: Client,
  targetHost: string,
  targetPort: number,
): Promise<ClientChannel> {
  return new Promise((resolve, reject) => {
    client.forwardOut("127.0.0.1", 0, targetHost, targetPort, (err, stream) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(stream);
    });
  });
}

export function bindForwardIn(
  client: Client,
  bindHost: string,
  bindPort: number,
): Promise<number> {
  return new Promise((resolve, reject) => {
    client.forwardIn(bindHost, bindPort, (err, actualPort) => {
      if (err) {
        reject(
          new Error(
            `Port forwarding failed: the SSH host could not listen on ${bindHost}:${bindPort}. The port may be taken there, or need root`,
            { cause: err },
          ),
        );
        return;
      }
      resolve(actualPort || bindPort);
    });
  });
}

/** A server that never answers must not hold up a stop. */
const UNBIND_WAIT_MS = 3_000;

/** Resolves once the server let go of the port, or did not answer in time. */
export function unbindForwardIn(
  client: Client,
  bindHost: string,
  bindPort: number,
  log?: FeatureLog,
): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, UNBIND_WAIT_MS);
    timer.unref?.();
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    try {
      client.unforwardIn(bindHost, bindPort, (err) => {
        if (err) {
          log?.warn(
            `Failed to unbind tunnel listener ${bindHost}:${bindPort}: ${err.message}`,
          );
        }
        done();
      });
    } catch {
      // The connection may already be gone.
      done();
    }
  });
}

// The socket calls are OpenSSH extensions, so other servers refuse them.

export function forwardOutSocket(
  client: Client,
  socketPath: string,
): Promise<ClientChannel> {
  return new Promise((resolve, reject) => {
    client.openssh_forwardOutStreamLocal(socketPath, (err, stream) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(stream);
    });
  });
}

/** Listens on a socket on the SSH host. */
export function bindSocketIn(
  client: Client,
  socketPath: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    client.openssh_forwardInStreamLocal(socketPath, (err) => {
      if (err) {
        reject(
          new Error(
            `${err.message} (socket ${socketPath}; an old socket file there must be removed first)`,
          ),
        );
        return;
      }
      resolve();
    });
  });
}

export function unbindSocketIn(
  client: Client,
  socketPath: string,
  log?: FeatureLog,
): void {
  try {
    client.openssh_unforwardInStreamLocal(socketPath, (err) => {
      if (err) {
        log?.warn(
          `Failed to unbind tunnel socket ${socketPath}: ${err.message}`,
        );
      }
    });
  } catch {
    // The connection may already be gone.
  }
}

/**
 * Calls back for each connection to a socket bound with bindSocketIn. Other
 * tunnels on a shared connection have their own paths.
 */
export function onSocketConnection(
  client: Client,
  socketPath: string,
  take: (accept: () => Duplex) => void,
): () => void {
  const listener = (info: { socketPath: string }, accept: () => Duplex) => {
    if (info.socketPath === socketPath) take(accept);
  };
  client.on("unix connection", listener);
  return () => {
    client.off("unix connection", listener);
  };
}

/** Joins a connection to its other end, both ways, until either is gone. */
export function joinStreams(inbound: Duplex, outbound: Duplex): void {
  // Closed while the other end was opening.
  if (inbound.destroyed) {
    outbound.destroy();
    return;
  }
  inbound.pipe(outbound).pipe(inbound);
  inbound.on("error", () => outbound.destroy());
  outbound.on("error", () => inbound.destroy());
  // Gone without saying it is done, as after a reset.
  inbound.on("close", () => outbound.destroy());
  outbound.on("close", () => inbound.end(() => inbound.destroy()));
}

export function pipeTunnelStreams(
  inbound: Duplex,
  outboundPromise: Promise<Duplex>,
  tunnelName: string,
  log?: FeatureLog,
): void {
  // A reset while the channel is still opening.
  inbound.on("error", () => inbound.destroy());
  outboundPromise
    .then((outbound) => joinStreams(inbound, outbound))
    .catch((error: unknown) => {
      log?.warn(
        `Tunnel ${tunnelName} could not open its outbound stream: ${getErrorMessage(
          error,
        )}`,
      );
      inbound.destroy();
    });
}
