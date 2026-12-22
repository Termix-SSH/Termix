import net from "net";
import type { Duplex } from "stream";
import type { Client } from "ssh2";
import type { PluginContext } from "../../plugins/sdk/backend.js";
import type { RemoteDesktopLogger } from "./log.js";
import { runningTunnelsAccess } from "../tunnels/service.js";
import type { PeerCheck } from "./tunnel-peers.js";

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
  bindHost: string;
  /** Names the forward, so each session gets one of its own. */
  connectId: string;
  /** Set when the listener is not on loopback: who may dial it. */
  allowPeer?: PeerCheck | null;
}

/**
 * A local port guacd can dial that reaches the target through the host's
 * jump hosts.
 *
 * One hop is exactly what the Tunnels feature's forward does, so that is used
 * when it is running and the user may use it. A chain, or no Tunnels
 * feature, goes through ctx.ssh.jumpChain with a listener of our own. Either
 * way the caller closes it when the session ends.
 */
export async function openJumpTunnel(
  ctx: PluginContext,
  log: RemoteDesktopLogger,
  request: JumpTunnelRequest,
): Promise<JumpTunnel> {
  // The Tunnels forward has no peer check, so it only serves loopback.
  if (request.jumpHosts.length === 1 && !request.allowPeer) {
    const viaTunnels = await forwardThroughTunnels(log, request);
    if (viaTunnels) return viaTunnels;
  }
  return forwardThroughChain(ctx, log, request);
}

async function forwardThroughTunnels(
  log: RemoteDesktopLogger,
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
        bindHost: request.bindHost,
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
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

async function forwardThroughChain(
  ctx: PluginContext,
  log: RemoteDesktopLogger,
  request: JumpTunnelRequest,
): Promise<JumpTunnel> {
  // The chain dials the first hop through that hop's own SOCKS5 settings;
  // the target host's proxy config does not apply to it.
  const { client, dispose } = await ctx.ssh.jumpChain<Client>(
    request.jumpHosts,
  );
  return listenForDisplay(log, {
    bindHost: request.bindHost,
    allowPeer: request.allowPeer,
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
export async function listenForDisplay(
  log: RemoteDesktopLogger,
  options: {
    bindHost: string;
    allowPeer?: PeerCheck | null;
    dial: () => Promise<Duplex>;
    dispose: () => unknown;
  },
): Promise<JumpTunnel> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    if (options.allowPeer && !options.allowPeer(socket.remoteAddress)) {
      refusePeer(log, socket);
      return;
    }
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
      // listen-host-ok: an external guacd in another container dials in
      server.listen(0, options.bindHost, () =>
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

/** Drops a connection from an address that is not guacd. */
export function refusePeer(log: RemoteDesktopLogger, socket: net.Socket): void {
  log.warn(
    "Refused a remote desktop tunnel connection that did not come from guacd. Set GUACD_TUNNEL_PEERS if guacd connects from another address",
    { operation: "guac_tunnel_peer_refused", peer: socket.remoteAddress },
  );
  socket.destroy();
}
