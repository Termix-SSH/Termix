import type { AsyncResource } from "node:async_hooks";
import { createServer, Socket, type Server } from "node:net";
import type { Client, ClientChannel } from "ssh2";
import type { Duplex } from "node:stream";
import type { HostConnection } from "../../hosts/connect/connections.js";
import type { TunnelConfig } from "./types.js";
import { assertTarget, dialAllowed, targetRule } from "./target-guard.js";
import {
  bindForwardIn,
  bindSocketIn,
  forwardOut,
  forwardOutSocket,
  onSocketConnection,
  joinStreams,
  pipeTunnelStreams,
  unbindForwardIn,
  unbindSocketIn,
} from "./ssh-primitives.js";
import { handleSocks5Connect } from "./socks5-relay.js";
import {
  getTunnelBindHost,
  getTunnelMode,
  resolveS2SLocalTargetHost,
  shouldEstablishDirectTunnel,
} from "./utils.js";
import type { FeatureContext } from "../types.js";

const CONNECT_TIMEOUT_MS = 60_000;

/** Why the server could not listen, in words for the tunnel's row. */
function listenFailure(
  error: NodeJS.ErrnoException,
  host: string,
  port: number,
): Error {
  const message =
    error.code === "EADDRINUSE"
      ? `Port ${port} is already in use on the Termix server`
      : error.code === "EACCES"
        ? `The Termix server may not listen on port ${port}. Ports below 1024 need extra rights`
        : error.code === "EADDRNOTAVAIL"
          ? `${host} is not an address of the Termix server`
          : error.message;
  return Object.assign(new Error(message), { code: "listen-failed" });
}

/** What opening a tunnel needs from the manager that owns it. */
export interface EstablishContext {
  ctx: FeatureContext;
  background: AsyncResource;
  runtimes: Map<string, TunnelRuntime>;
  cleanup: (name: string, force?: boolean) => Promise<void>;
}

/**
 * Opens the SSH legs and the listener for one tunnel. Direct tunnels listen
 * here or on the source host; managed ones bind on one host and send out
 * through the other.
 */
export function createEstablisher({
  ctx,
  background,
  runtimes,
  cleanup,
}: EstablishContext) {
  const log = ctx.log;

  /** One SSH leg, as the tunnel's owner, through core's connect pipeline. */
  async function openLeg(
    userId: string,
    hostId: number,
    sock?: ClientChannel,
  ): Promise<HostConnection> {
    return ctx.asUser(userId, () =>
      ctx.ssh.connect(hostId, {
        purpose: "tunnel",
        profile: "forward",
        timeoutMs: CONNECT_TIMEOUT_MS,
        sock,
      }),
    );
  }

  function directTargetHost(config: TunnelConfig): string {
    const target = config.targetHost?.trim();
    if (target) return target;
    if (
      config.endpointHostId !== undefined &&
      config.endpointHostId === config.sourceHostId
    ) {
      return "127.0.0.1";
    }
    return config.endpointHost || "127.0.0.1";
  }

  /**
   * The direct tunnel that listens on the SSH host. This server dials the
   * address, so only one the tunnel's owner may reach is allowed.
   */
  async function establishReverse(
    source: HostConnection,
    config: TunnelConfig,
  ): Promise<TunnelRuntime> {
    const sourceClient = source.client;
    const name = config.name;
    const bindHost = getTunnelBindHost(config);
    const targetHost = directTargetHost(config);
    const targetPort = config.endpointPort;
    const rule = await targetRule(config.requestingUserId);
    await assertTarget(bindHost, rule);

    const sockets = new Set<Socket>();
    const dialFromHere = (inbound: Duplex) => {
      const local = new Socket({ allowHalfOpen: true });
      sockets.add(local);
      local.on("error", (error) => {
        log.warn(`Tunnel ${name} could not connect: ${error.message}`);
        inbound.destroy();
      });
      local.on("close", () => sockets.delete(local));
      dialAllowed(local, targetPort, bindHost, rule, () =>
        joinStreams(inbound, local),
      );
    };
    const closeSockets = () => {
      for (const socket of sockets) socket.destroy();
      sockets.clear();
    };

    if (config.listenSocket) {
      const path = config.listenSocket;
      await bindSocketIn(sourceClient, path);
      const off = onSocketConnection(sourceClient, path, (accept) =>
        dialFromHere(accept()),
      );
      return {
        sourceClient,
        bindHost: path,
        bindPort: 0,
        close: () => {
          off();
          unbindSocketIn(sourceClient, path, log);
          closeSockets();
          source.dispose();
        },
      };
    }

    const remoteBindPort = await bindForwardIn(
      sourceClient,
      targetHost,
      config.sourcePort,
    );
    const onTcp = (
      info: { destPort: number },
      accept: () => Duplex,
      reject: () => void,
    ) => {
      if (info.destPort !== remoteBindPort) reject();
      else dialFromHere(accept());
    };
    sourceClient.on("tcp connection", onTcp);

    return {
      sourceClient,
      bindHost: targetHost,
      bindPort: remoteBindPort,
      close: () => {
        sourceClient.off("tcp connection", onTcp);
        void unbindForwardIn(sourceClient, targetHost, remoteBindPort, log);
        closeSockets();
        source.dispose();
      },
    };
  }

  async function establishDirect(
    source: HostConnection,
    config: TunnelConfig,
  ): Promise<TunnelRuntime> {
    const sourceClient = source.client;
    const name = config.name;
    const mode = getTunnelMode(config);
    const bindHost = getTunnelBindHost(config);
    const targetHost = directTargetHost(config);
    const targetPort = config.endpointPort;

    // The other end of a direct tunnel is this server, whose sockets no
    // tunnel may touch. Every way of starting a tunnel passes here.
    const serverSocket =
      mode === "remote" ? config.targetSocket : config.listenSocket;
    if (serverSocket) {
      throw new Error("A socket can only be on an SSH host");
    }

    if (mode === "remote") {
      return establishReverse(source, config);
    }

    // Local and dynamic: listen here, forward through the source.
    const sockets = new Set<Socket>();
    // Half open, so a client that only stops sending still gets its answer.
    const server: Server = createServer(
      { allowHalfOpen: true },
      background.bind((socket: Socket) => {
        sockets.add(socket);
        socket.on("close", () => sockets.delete(socket));
        socket.on("error", () => {
          sockets.delete(socket);
          socket.destroy();
        });

        if (mode === "dynamic") {
          handleSocks5Connect(
            socket,
            (host, port) => forwardOut(sourceClient, host, port),
            name,
            log,
          );
          return;
        }

        (config.targetSocket
          ? forwardOutSocket(sourceClient, config.targetSocket)
          : forwardOut(sourceClient, targetHost, targetPort)
        )
          .then((outbound) => joinStreams(socket, outbound))
          .catch(() => socket.destroy());
      }),
    );

    const boundPort = await new Promise<number>((resolve, reject) => {
      const failed = (error: NodeJS.ErrnoException) =>
        reject(listenFailure(error, bindHost, config.sourcePort));
      server.once("error", failed);
      // listen-host-ok: a tunnel binds the address the user picked
      server.listen({ host: bindHost, port: config.sourcePort }, () => {
        server.removeListener("error", failed);
        // With port 0 the kernel picks, so report what was actually bound.
        resolve((server.address() as { port: number }).port);
      });
    });

    // Out of file handles and the like, which would else stop Termix.
    server.on("error", (error) =>
      log.warn(`Tunnel ${name} listener error: ${error.message}`),
    );

    let idleTimer: NodeJS.Timeout | undefined;
    const close = () => {
      if (idleTimer) clearInterval(idleTimer);
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      server.close();
      source.dispose();
    };

    // On-demand tunnels close themselves once nothing has used them for a
    // while. The socket set only exists in here, so the timer does too.
    if (config.idleTimeoutMs && config.idleTimeoutMs > 0) {
      const idleTimeoutMs = config.idleTimeoutMs;
      let idleSince: number | null = Date.now();
      idleTimer = setInterval(
        background.bind(() => {
          if (sockets.size > 0) {
            idleSince = null;
            return;
          }
          if (idleSince === null) {
            idleSince = Date.now();
            return;
          }
          if (Date.now() - idleSince < idleTimeoutMs) return;
          // Acts by name, so skip it if a reopen already replaced this one.
          if (runtimes.get(name)?.sourceClient !== sourceClient) return;
          log.info(`Closing idle tunnel ${name}`);
          void cleanup(name, true);
        }),
        Math.min(30_000, idleTimeoutMs),
      );
      idleTimer.unref();
    }

    log.info(
      `Tunnel ${name} listening on ${bindHost}:${boundPort} (${mode}) to ${targetHost}:${targetPort}`,
    );

    return { sourceClient, bindHost, bindPort: boundPort, close };
  }

  async function establishManaged(
    source: HostConnection,
    config: TunnelConfig,
  ): Promise<TunnelRuntime> {
    const sourceClient = source.client;
    const name = config.name;
    if (config.endpointHostId === undefined || !config.endpointIP) {
      throw new Error("Endpoint host not found");
    }

    const channel = await forwardOut(
      sourceClient,
      config.endpointIP,
      config.endpointSSHPort ?? 22,
    );
    let endpoint: HostConnection;
    try {
      endpoint = await openLeg(
        config.requestingUserId,
        config.endpointHostId,
        channel,
      );
    } catch (error) {
      channel.destroy();
      throw error;
    }
    const endpointClient = endpoint.client;

    const mode = getTunnelMode(config);
    const bindHost = getTunnelBindHost(config);
    const bindClient = mode === "remote" ? endpointClient : sourceClient;
    const outboundClient = mode === "remote" ? sourceClient : endpointClient;
    const bindPort =
      mode === "remote" ? config.endpointPort : config.sourcePort;
    const targetHost =
      mode === "remote"
        ? config.targetHost || "127.0.0.1"
        : resolveS2SLocalTargetHost(config);
    const targetPort =
      mode === "remote" ? config.sourcePort : config.endpointPort;

    const { listenSocket, targetSocket } = config;
    const outbound = () =>
      targetSocket
        ? forwardOutSocket(outboundClient, targetSocket)
        : forwardOut(outboundClient, targetHost, targetPort);
    const take = (accept: () => Duplex) => {
      const inbound = accept();
      if (mode === "dynamic") {
        handleSocks5Connect(
          inbound,
          (host, port) => forwardOut(outboundClient, host, port),
          name,
          log,
        );
        return;
      }
      pipeTunnelStreams(inbound, outbound(), name, log);
    };

    let actualPort = 0;
    let stopListening: () => void;
    try {
      if (listenSocket) {
        await bindSocketIn(bindClient, listenSocket);
        const off = onSocketConnection(bindClient, listenSocket, take);
        stopListening = () => {
          off();
          unbindSocketIn(bindClient, listenSocket, log);
        };
      } else {
        actualPort = await bindForwardIn(bindClient, bindHost, bindPort);
        const onTcp = (
          info: { destPort: number },
          accept: () => Duplex,
          reject: () => void,
        ) => {
          if (info.destPort !== actualPort) reject();
          else take(accept);
        };
        bindClient.on("tcp connection", onTcp);
        stopListening = () => {
          bindClient.off("tcp connection", onTcp);
          void unbindForwardIn(bindClient, bindHost, actualPort, log);
        };
      }
    } catch (error) {
      endpoint.dispose();
      throw error;
    }

    // Losing the endpoint leg makes the tunnel useless, so let the source
    // close too and the usual disconnect handling take it from there.
    endpointClient.once("close", () => {
      if (runtimes.get(name)?.endpointClient === endpointClient) {
        source.dispose();
      }
    });

    log.info(
      `Tunnel ${name} bound ${listenSocket ?? `${bindHost}:${actualPort}`} (${mode}) to ${targetSocket ?? `${targetHost}:${targetPort}`}`,
    );

    return {
      sourceClient,
      endpointClient,
      bindHost: listenSocket ?? bindHost,
      bindPort: actualPort,
      close: () => {
        stopListening();
        endpoint.dispose();
        source.dispose();
      },
    };
  }

  async function establish(config: TunnelConfig): Promise<TunnelRuntime> {
    const source = await openLeg(config.requestingUserId, config.sourceHostId);
    try {
      return shouldEstablishDirectTunnel(config)
        ? await establishDirect(source, config)
        : await establishManaged(source, config);
    } catch (error) {
      source.dispose();
      throw error;
    }
  }

  return { establish, openLeg };
}
export interface TunnelRuntime {
  sourceClient: Client;
  endpointClient?: Client;
  bindHost: string;
  bindPort: number;
  close: () => void;
}
