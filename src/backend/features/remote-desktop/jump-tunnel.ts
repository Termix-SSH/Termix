import net from "net";
import type { Duplex } from "stream";
import { type FeatureLogger } from "../shared/logger.js";
import { runningTunnelsAccess } from "../tunnels/service.js";
import type { JumpTarget } from "../../hosts/lent-jump-hosts.js";
import type { FeatureContext } from "../types.js";
import { getErrorMessage } from "../../utils/error-message.js";

/** The engine dials from this process, so nothing else needs the port. */
export const LOOPBACK = "127.0.0.1";

/** The tunnels plugin keeps these names for on-demand forwards. */
const TUNNEL_NAME_PREFIX = "web:";
/** A forward nothing is using closes itself after this long. */
const FORWARD_IDLE_TIMEOUT_MS = 10 * 60 * 1000;

interface JumpTunnel {
  port: number;
  close: () => void;
}

interface JumpTunnelRequest {
  jumpHosts: Array<{ hostId: number }>;
  targetHost: string;
  targetPort: number;
  /** The saved host this is for, when it is one. */
  savedHost?: JumpTarget;
  /** Names the forward, so each session gets one of its own. */
  connectId: string;
}

/**
 * A loopback port the engine dials that reaches the target through the host's
 * jump hosts.
 *
 * One hop is exactly what the Tunnels feature's forward does, so that is used
 * when it is running and the user may use it. A chain, or no Tunnels
 * feature, goes through ctx.ssh.jumpChain with a listener of our own. Either
 * way the caller closes it when the session ends.
 */
export async function openJumpTunnel(
  ctx: FeatureContext,
  log: FeatureLogger,
  request: JumpTunnelRequest,
): Promise<JumpTunnel> {
  if (request.jumpHosts.length === 1) {
    const viaTunnels = await forwardThroughTunnels(log, request);
    if (viaTunnels) return viaTunnels;
  }
  return forwardThroughChain(ctx, request);
}

async function forwardThroughTunnels(
  log: FeatureLogger,
  request: JumpTunnelRequest,
): Promise<JumpTunnel | null> {
  const tunnels = runningTunnelsAccess();
  if (!tunnels) return null;
  const hopId = request.jumpHosts[0].hostId;
  try {
    const handle = await tunnels.forward(
      hopId,
      {
        targetHost: request.targetHost,
        targetPort: request.targetPort,
        bindHost: LOOPBACK,
      },
      {
        name: `${TUNNEL_NAME_PREFIX}${hopId}:rd-${request.connectId}`,
        idleTimeoutMs: FORWARD_IDLE_TIMEOUT_MS,
      },
    );
    return {
      port: handle.bindPort,
      close: () => void handle.close().catch(() => undefined),
    };
  } catch (error) {
    // A user without the tunnels permission still reaches their host.
    log.warn("Tunnels forward failed, using a jump chain instead", {
      operation: "guac_tunnels_forward",
      hopId,
      error: getErrorMessage(error),
    });
    return null;
  }
}

async function forwardThroughChain(
  ctx: FeatureContext,
  request: JumpTunnelRequest,
): Promise<JumpTunnel> {
  // The chain dials the first hop through that hop's own SOCKS5 settings;
  // the target host's proxy config does not apply to it.
  const { client, dispose } = await ctx.ssh.jumpChain(request.jumpHosts, {
    target: request.savedHost,
  });
  return listenForDisplay({
    dispose,
    dial: () =>
      new Promise((resolve, reject) =>
        client.forwardOut(
          "127.0.0.1",
          0,
          request.targetHost,
          request.targetPort,
          (error, stream) => (error ? reject(error) : resolve(stream)),
        ),
      ),
  });
}

/** A local port where every connection gets a stream of its own from `dial`. */
export async function listenForDisplay(options: {
  dial: () => Promise<Duplex>;
  dispose: () => unknown;
}): Promise<JumpTunnel> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    // An unhandled socket error would take the whole backend down.
    socket.on("error", () => socket.destroy());
    options.dial().then(
      (stream) => {
        stream.on("error", () => socket.destroy());
        if (socket.destroyed) {
          stream.destroy();
          return;
        }
        socket.once("close", () => stream.destroy());
        socket.pipe(stream).pipe(socket);
      },
      () => socket.destroy(),
    );
  });

  let port: number;
  try {
    port = await new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () =>
        resolve((server.address() as net.AddressInfo).port),
      );
    });
  } catch (error) {
    await options.dispose();
    throw error;
  }

  return {
    port,
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
      void options.dispose();
    },
  };
}
