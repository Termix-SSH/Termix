import type { AsyncResource } from "node:async_hooks";
import { createServer, Socket, type Server } from "node:net";
import type { Client, ClientChannel } from "ssh2";
import type {
  PluginContext,
  PluginSshConnection,
} from "../../plugins/sdk/backend.js";
import type { TunnelRuntime } from "./manager.js";
import type { TunnelConfig } from "./types.js";
import {
  bindForwardIn,
  forwardOut,
  pipeTunnelStreams,
  unbindForwardIn,
} from "./ssh-primitives.js";
import { handleSocks5Connect } from "./socks5-relay.js";
import {
  getTunnelBindHost,
  getTunnelMode,
  resolveS2SLocalTargetHost,
  shouldEstablishDirectTunnel,
} from "./utils.js";

const CONNECT_TIMEOUT_MS = 60_000;

/** What opening a tunnel needs from the manager that owns it. */
export interface EstablishContext {
  ctx: PluginContext;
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
  ): Promise<PluginSshConnection<Client>> {
    return ctx.asUser(userId, () =>
      ctx.ssh.connect<Client>(hostId, {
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

  async function establishDirect(
    source: PluginSshConnection<Client>,
    config: TunnelConfig,
  ): Promise<TunnelRuntime> {
    const sourceClient = source.client;
    const name = config.name;
    const mode = getTunnelMode(config);
    const bindHost = getTunnelBindHost(config);
    const targetHost = directTargetHost(config);
    const targetPort = config.endpointPort;

    if (mode === "remote") {
      const remoteBindPort = await bindForwardIn(
        sourceClient,
        targetHost,
        config.sourcePort,
      );
      const sockets = new Set<Socket>();
      const onTcp = (
        info: { destPort: number },
        accept: () => ClientChannel,
        reject: () => void,
      ) => {
        if (info.destPort !== remoteBindPort) {
          reject();
          return;
        }
        const inbound = accept();
        const local = new Socket();
        sockets.add(local);
        local.connect(targetPort, bindHost, () => {
          pipeTunnelStreams(inbound, Promise.resolve(local), name, log);
        });
        local.on("error", () => {
          inbound.destroy();
          sockets.delete(local);
        });
        local.on("close", () => sockets.delete(local));
      };
      sourceClient.on("tcp connection", onTcp);

      return {
        sourceClient,
        bindHost: targetHost,
        bindPort: remoteBindPort,
        close: () => {
          sourceClient.off("tcp connection", onTcp);
          unbindForwardIn(sourceClient, targetHost, remoteBindPort, log);
          for (const socket of sockets) socket.destroy();
          sockets.clear();
          source.dispose();
        },
      };
    }

    // Local and dynamic: listen here, forward through the source.
    const sockets = new Set<Socket>();
    const server: Server = createServer(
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

        forwardOut(sourceClient, targetHost, targetPort)
          .then((outbound) =>
            pipeTunnelStreams(socket, Promise.resolve(outbound), name, log),
          )
          .catch(() => socket.destroy());
      }),
    );

    const boundPort = await new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      // listen-host-ok: a tunnel binds the address the user picked
      server.listen({ host: bindHost, port: config.sourcePort }, () => {
        server.removeListener("error", reject);
        // With port 0 the kernel picks, so report what was actually bound.
        resolve((server.address() as { port: number }).port);
      });
    });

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
    source: PluginSshConnection<Client>,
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
    let endpoint: PluginSshConnection<Client>;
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

    let actualPort: number;
    try {
      actualPort = await bindForwardIn(bindClient, bindHost, bindPort);
    } catch (error) {
      endpoint.dispose();
      throw error;
    }

    const onTcp = (
      info: { destPort: number },
      accept: () => ClientChannel,
      reject: () => void,
    ) => {
      if (info.destPort !== actualPort) {
        reject();
        return;
      }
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
      pipeTunnelStreams(
        inbound,
        forwardOut(outboundClient, targetHost, targetPort),
        name,
        log,
      );
    };
    bindClient.on("tcp connection", onTcp);

    // Losing the endpoint leg makes the tunnel useless, so let the source
    // close too and the usual disconnect handling take it from there.
    endpointClient.once("close", () => {
      if (runtimes.get(name)?.endpointClient === endpointClient) {
        source.dispose();
      }
    });

    log.info(
      `Tunnel ${name} bound ${bindHost}:${actualPort} (${mode}) to ${targetHost}:${targetPort}`,
    );

    return {
      sourceClient,
      endpointClient,
      bindHost,
      bindPort: actualPort,
      close: () => {
        bindClient.off("tcp connection", onTcp);
        unbindForwardIn(bindClient, bindHost, actualPort, log);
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
