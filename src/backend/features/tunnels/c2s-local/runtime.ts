import { AsyncResource } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import net from "node:net";
import type { Socket } from "node:net";
import { WebSocket } from "ws";
import {
  SESSION_EXPIRED_ERROR,
  failure,
  localAddress,
  normalizeAddresses,
  normalizeError,
  parseSocks5Target,
  remoteAddress,
  tunnelMode,
  tunnelName as nameOf,
  type C2SFailure,
  type C2STunnel,
} from "./addresses.js";
import { startRemote, type RemoteContext } from "./remote.js";
import { checkConnection } from "./streams.js";
import {
  dialAddress,
  guessScheme,
  openTcp,
  type WebScheme,
} from "../web-probe.js";
import {
  listenSocketPath,
  lockListenSocket,
  prepareListenSocket,
} from "./socket-path.js";
import { socketOf } from "../../../../types/tunnels/sockets.js";

/** What the desktop knows about the server it is linked to. */
export interface LinkInfo {
  serverUrl: string;
  token: string | null;
  headers: Record<string, string>;
  allowInvalidCertificate: boolean;
}

export interface TunnelStatus {
  connected: boolean;
  status: string;
  reason?: string;
}

interface C2SRuntimeDeps {
  getLink: () => Promise<LinkInfo | null>;
  linkJson: (pathname: string) => Promise<unknown>;
  /** The relay socket's path on the linked server. */
  relayPath: string;
  attachAuth: (ws: WebSocket, tunnelName: string) => void;
  onStatuses: (statuses: Record<string, TunnelStatus>) => void;
  log: (message: string, data?: unknown) => void;
  /** Test seams. */
  createWebSocket?: (
    url: string,
    options: { headers: Record<string, string>; rejectUnauthorized?: boolean },
  ) => WebSocket;
  netImpl?: Pick<typeof net, "createServer" | "createConnection">;
}

export interface Runtime {
  server?: net.Server;
  ws?: WebSocket;
  authSocket?: WebSocket;
  sockets: Set<Socket> | Map<string, Socket>;
  mode?: string;
  sourceHostId?: number;
  sourcePort: number;
  bindHost: string;
  remoteAddress?: string;
  /** The socket this computer listens on, instead of an address and port. */
  listenSocket?: string;
  /** Where a remote tunnel sends on this computer. */
  targetPort?: number;
  status: TunnelStatus;
  close?: () => void;
}

const PING_MS = 25_000;
const TEST_TIMEOUT_MS = 180_000;

export type StartResult =
  | { success: true; tunnelName: string }
  | C2SFailure
  | { success: false; error: string };

type TestResult =
  { success: true } | C2SFailure | { success: false; error: string };

export function checkLocalPortAvailable(
  host: string,
  port: number,
  netImpl: Pick<typeof net, "createServer"> = net,
): Promise<{ available: boolean; error?: string }> {
  return new Promise((resolve) => {
    const server = netImpl.createServer();
    server.once("error", (error) => {
      resolve({ available: false, error: error.message });
    });
    server.once("listening", () => {
      server.close(() => resolve({ available: true }));
    });
    // listen-host-ok: checks the address the user picked for a tunnel
    server.listen({ host, port });
  });
}

// A proxy in front of the server may drop an idle WebSocket, which stopped
// the tunnel. Pings count as traffic.
export function keepSocketAlive(ws: WebSocket, intervalMs = PING_MS): void {
  const timer = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) ws.ping();
  }, intervalMs);
  timer.unref?.();
  ws.once("close", () => clearInterval(timer));
}

export function createC2SRuntime(deps: C2SRuntimeDeps) {
  // A listener outlives the request that started it, and that request's
  // token stops working 30 s after it ends. Its connections run here.
  const background = new AsyncResource("c2s-listeners");
  const runtimes = new Map<string, Runtime>();
  const netImpl = deps.netImpl ?? net;
  const log = deps.log;

  const statuses = () => {
    const out: Record<string, TunnelStatus> = {};
    for (const name of runtimes.keys()) out[name] = statusOf(name);
    return out;
  };
  const statusOf = (name: string): TunnelStatus =>
    runtimes.get(name)?.status || { connected: false, status: "DISCONNECTED" };
  const emit = () => deps.onStatuses(statuses());
  const setStatus = (name: string, status: TunnelStatus) => {
    const runtime = runtimes.get(name);
    if (runtime) {
      runtime.status = status;
      emit();
    }
  };
  const setError = (name: string, message: string) => {
    log(`[c2s] ${name} failed:`, message);
    setStatus(name, { connected: false, status: "ERROR", reason: message });
  };

  const remoteContext: RemoteContext = {
    runtimes,
    netImpl,
    log,
    emit,
    setStatus,
    setError,
    openSocket,
  };

  async function requireLink(): Promise<LinkInfo> {
    const link = await deps.getLink();
    if (!link) {
      throw new Error(
        "This device is not linked to a Termix server. Link it in Sync first.",
      );
    }
    return link;
  }

  async function relayTarget(): Promise<{
    url: string;
    headers: Record<string, string>;
    rejectUnauthorized?: boolean;
  }> {
    const link = await requireLink();
    if (!link.token) throw new Error(SESSION_EXPIRED_ERROR);
    const url = `${link.serverUrl.replace(/(?<!\/)\/+$/, "")}${deps.relayPath}`
      .replace(/^http:/, "ws:")
      .replace(/^https:/, "wss:");
    return {
      url,
      headers: link.headers,
      ...(url.startsWith("wss:") && link.allowInvalidCertificate
        ? { rejectUnauthorized: false }
        : {}),
    };
  }

  async function openSocket(
    name: string,
  ): Promise<{ ws: WebSocket; url: string }> {
    const target = await relayTarget();
    const options = {
      headers: target.headers,
      ...(target.rejectUnauthorized === false
        ? { rejectUnauthorized: false }
        : {}),
    };
    const ws = deps.createWebSocket
      ? deps.createWebSocket(target.url, options)
      : new WebSocket(target.url, options);
    deps.attachAuth(ws, name);
    keepSocketAlive(ws);
    return { ws, url: target.url };
  }

  async function resolveSourceHost(tunnel: C2STunnel): Promise<C2STunnel> {
    const normalized = normalizeAddresses(tunnel);
    const syncId =
      typeof normalized.sourceHostSyncId === "string"
        ? normalized.sourceHostSyncId.trim()
        : "";
    if (!syncId) return normalized;

    type RemoteHost = { id?: unknown; name?: string } | null;
    let remoteHost: RemoteHost = null;
    try {
      remoteHost = (await deps.linkJson(
        `/sync/v2/hosts/${encodeURIComponent(syncId)}`,
      )) as RemoteHost;
    } catch (error) {
      const kind = (error as { kind?: string })?.kind;
      if (kind === "signed_out") throw new Error(SESSION_EXPIRED_ERROR);
    }
    const remoteHostId = Number(remoteHost?.id);
    if (!Number.isInteger(remoteHostId) || remoteHostId < 1) {
      throw new Error(
        "The intermediate host is not on the server yet. Sync, then try again.",
      );
    }

    return {
      ...normalized,
      sourceHostId: remoteHostId,
      sourceHostSyncId: syncId,
      sourceHostName: remoteHost?.name || normalized.sourceHostName,
      endpointHost: normalized.endpointHost || remoteHost?.name,
    };
  }

  async function openRelay(
    tunnel: C2STunnel,
    targetHost: string,
    targetPort: number,
    socket: Socket,
    initialData?: Buffer,
  ): Promise<void> {
    // SOCKS negotiation leaves the socket flowing. Keep incoming bytes buffered
    // while resolving the relay, before its data handler can be installed.
    socket.pause();
    const tunnelConfig = normalizeAddresses(tunnel);
    const name = tunnel.name || nameOf(tunnel);
    const { ws, url } = await openSocket(name);
    log(`[c2s] opening relay for ${name}`, { url, targetHost, targetPort });
    const pendingChunks: Buffer[] = [];
    let ready = false;
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      try {
        socket.destroy();
      } catch {
        // expected during shutdown
      }
      try {
        ws.close();
      } catch {
        // expected during shutdown
      }
    };

    const sendChunk = (chunk: Buffer) => {
      if (ready && ws.readyState === WebSocket.OPEN) ws.send(chunk);
      else pendingChunks.push(chunk);
    };

    socket.on("data", sendChunk);
    socket.resume();
    socket.on("close", cleanup);
    // One connection failing must not stop the tunnel: the listener refuses
    // new connections while the tunnel is not connected, and a browser opens
    // many at once.
    socket.on("error", (error) => {
      log(`[c2s] ${name} local socket error:`, error.message);
      cleanup();
    });
    ws.on("close", cleanup);
    ws.on("error", (error) => {
      log(`[c2s] ${name} relay error:`, error.message);
      cleanup();
    });

    ws.on("open", () => {
      ws.send(
        JSON.stringify({ type: "open", tunnelConfig, targetHost, targetPort }),
      );
    });

    ws.on("message", (data, isBinary) => {
      if (isBinary) {
        socket.write(Buffer.isBuffer(data) ? data : Buffer.from(data as never));
        return;
      }

      try {
        const message = JSON.parse(data.toString());
        if (message.type === "ready") {
          ready = true;
          if (initialData?.length) ws.send(initialData);
          while (pendingChunks.length > 0) ws.send(pendingChunks.shift()!);
        } else if (message.type === "error") {
          const relayError = normalizeError(
            message.error,
            "Relay rejected the client tunnel",
          );
          log("[c2s] relay error:", relayError);
          if (relayError === SESSION_EXPIRED_ERROR) setError(name, relayError);
          cleanup();
        }
      } catch (error) {
        log("[c2s] invalid relay message:", (error as Error).message);
        cleanup();
      }
    });
  }

  async function testRelay(
    tunnel: C2STunnel,
    targetHost?: string,
    targetPort?: number,
    runtime?: Runtime,
  ): Promise<TestResult> {
    const tunnelConfig = normalizeAddresses(tunnel);
    const name = tunnel.name || nameOf(tunnel);
    if (runtime && runtimes.get(tunnel.name as string) !== runtime) {
      return { success: false, error: "Tunnel stopped" };
    }
    const { ws } = await openSocket(name);
    if (runtime) runtime.authSocket = ws;

    return new Promise((resolve) => {
      let settled = false;
      // The relay sends its reason and then closes; keep the reason.
      let relayError: string | null = null;
      const settle = (result: TestResult) => {
        if (settled) return;
        settled = true;
        try {
          if (!runtime || !result.success) ws.close();
        } catch {
          // expected during shutdown
        }
        resolve(result);
      };

      const timer = setTimeout(
        () => settle({ success: false, error: "Tunnel test timed out" }),
        TEST_TIMEOUT_MS,
      );

      ws.on("open", () => {
        ws.send(
          JSON.stringify({
            type: "test",
            keepAlive: !!runtime,
            tunnelConfig,
            targetHost,
            targetPort,
          }),
        );
      });
      ws.on("message", (data, isBinary) => {
        if (isBinary) return;
        try {
          const message = JSON.parse(data.toString());
          if (message.type === "ready") {
            clearTimeout(timer);
            settle({ success: true });
          } else if (message.type === "error") {
            clearTimeout(timer);
            relayError = normalizeError(message.error, "Tunnel test failed");
            settle(failure(message.error, "Tunnel test failed"));
          }
        } catch (error) {
          clearTimeout(timer);
          settle(failure((error as Error).message, "Tunnel test failed"));
        }
      });
      ws.on("error", (error) => {
        clearTimeout(timer);
        settle(failure(error.message, "Tunnel test failed"));
      });
      ws.on("close", () => {
        if (runtime && runtimes.get(tunnel.name as string) === runtime) {
          setError(
            tunnel.name as string,
            relayError || "Endpoint SSH connection closed",
          );
        }
        clearTimeout(timer);
        settle({ success: false, error: "Tunnel test connection closed" });
      });
    });
  }

  async function test(tunnel: C2STunnel, index = 0): Promise<TestResult> {
    const resolved = await resolveSourceHost(tunnel);
    const mode = tunnelMode(resolved);
    const testTunnel: C2STunnel = {
      ...normalizeAddresses(resolved),
      name: `${nameOf(resolved, index)}::test`,
      mode,
    };
    const local = localAddress(testTunnel);
    const remote = remoteAddress(testTunnel);
    const sourcePort = Number(resolved.sourcePort);
    const endpointPort = Number(resolved.endpointPort);

    if (!resolved.sourceHostId) {
      return { success: false, error: "Endpoint SSH host is required" };
    }

    if (mode === "remote") {
      const path = socketOf(resolved.targetSocket);
      const localTarget = await checkConnection(
        path ? { path } : { host: local, port: endpointPort },
      );
      if (!localTarget.success) {
        return {
          success: false,
          error: `Local target ${path ?? `${local}:${endpointPort}`} is not reachable: ${localTarget.error}`,
        };
      }
      return testRelay(testTunnel);
    }

    const listenSocket = socketOf(resolved.listenSocket);
    if (listenSocket) {
      try {
        const file = listenSocketPath(listenSocket);
        if (!runtimes.get(nameOf(resolved, index))) {
          await prepareListenSocket(file);
        }
      } catch (error) {
        return { success: false, error: (error as Error).message };
      }
    } else if (
      !Number.isInteger(sourcePort) ||
      sourcePort < 1 ||
      sourcePort > 65535
    ) {
      return { success: false, error: "Invalid local port" };
    } else if (!runtimes.get(nameOf(resolved, index))) {
      const availability = await checkLocalPortAvailable(
        local,
        sourcePort,
        netImpl,
      );
      if (!availability.available) {
        return {
          success: false,
          error: `Local listener ${local}:${sourcePort} is not available: ${availability.error}`,
        };
      }
    }

    if (mode === "dynamic") return testRelay(testTunnel);
    if (socketOf(resolved.targetSocket)) return testRelay(testTunnel);

    if (!Number.isInteger(endpointPort) || endpointPort < 1) {
      return { success: false, error: "Invalid remote port" };
    }
    return testRelay(testTunnel, remote, endpointPort);
  }

  function handleDynamicConnection(tunnel: C2STunnel, socket: Socket): void {
    const name = tunnel.name || nameOf(tunnel);
    let buffer: Buffer = Buffer.alloc(0);
    let stage = "greeting";

    const fail = (code = 0x01, message = "SOCKS5 request failed") => {
      setError(name, message);
      if (!socket.destroyed) {
        socket.write(Buffer.from([0x05, code, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
        socket.destroy();
      }
    };

    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);

      try {
        if (stage === "greeting") {
          if (buffer.length < 2) return;
          if (buffer[0] !== 0x05) {
            fail(0x01, "Invalid SOCKS5 greeting");
            return;
          }
          const methodsLength = buffer[1];
          if (buffer.length < 2 + methodsLength) return;
          socket.write(Buffer.from([0x05, 0x00]));
          buffer = buffer.subarray(2 + methodsLength);
          stage = "connect";
        }

        if (stage === "connect") {
          const target = parseSocks5Target(buffer);
          if (!target) return;

          stage = "piping";
          socket.off("data", onData);
          const remainder = buffer.subarray(target.bytesRead);
          socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
          openRelay(tunnel, target.host, target.port, socket, remainder).catch(
            (error: Error) => {
              const message = normalizeError(
                error.message,
                "Dynamic relay failed",
              );
              log("[c2s] dynamic relay failed:", message);
              fail(0x05, message);
            },
          );
        }
      } catch (error) {
        log("[c2s] SOCKS5 parse failed:", (error as Error).message);
        fail(0x01, (error as Error).message || "SOCKS5 parse failed");
      }
    };

    socket.on("data", onData);
    socket.on("error", () => socket.destroy());
  }

  function handleLocalConnection(tunnel: C2STunnel, socket: Socket): void {
    const name = tunnel.name || nameOf(tunnel);
    openRelay(
      tunnel,
      remoteAddress(tunnel),
      Number(tunnel.endpointPort),
      socket,
    ).catch((error: Error) => {
      const message = normalizeError(error.message, "Local relay failed");
      log("[c2s] local relay failed:", message);
      if (message === SESSION_EXPIRED_ERROR) setError(name, message);
      socket.destroy();
    });
  }

  async function start(tunnel: C2STunnel, index = 0): Promise<StartResult> {
    const resolved = await resolveSourceHost(tunnel);
    const mode = tunnelMode(resolved);
    const name = nameOf(resolved, index);
    const tunnelConfig: C2STunnel = {
      ...normalizeAddresses(resolved),
      sessionId: randomUUID(),
    };
    const bindHost = localAddress(tunnelConfig);
    const sourcePort = socketOf(resolved.listenSocket)
      ? 0
      : Number(resolved.sourcePort);
    log(`[c2s] starting tunnel ${name}`, {
      mode,
      bindHost,
      remoteAddress: remoteAddress(tunnelConfig),
      sourcePort,
      sourceHostId: resolved.sourceHostId,
      sourceHostSyncId: resolved.sourceHostSyncId,
      endpointPort: resolved.endpointPort,
    });

    if (mode === "remote") return startRemote(remoteContext, resolved, index);
    if (!resolved.sourceHostId) {
      return { success: false, error: "Endpoint SSH host is required" };
    }
    let listenSocket: string | undefined;
    const wanted = socketOf(resolved.listenSocket);
    if (wanted && mode !== "dynamic") {
      try {
        listenSocket = listenSocketPath(wanted);
      } catch (error) {
        return { success: false, error: (error as Error).message };
      }
    } else if (
      !Number.isInteger(sourcePort) ||
      sourcePort < 1 ||
      sourcePort > 65535
    ) {
      return { success: false, error: "Invalid local port" };
    }

    if (runtimes.get(name)) return { success: true, tunnelName: name };

    for (const runtime of runtimes.values()) {
      if (
        runtime.mode !== "remote" &&
        (listenSocket
          ? runtime.listenSocket === listenSocket
          : runtime.bindHost === bindHost && runtime.sourcePort === sourcePort)
      ) {
        return {
          success: false,
          error: `Another client tunnel already uses ${listenSocket ?? `${bindHost}:${sourcePort}`}`,
        };
      }
    }

    if (listenSocket) {
      try {
        await prepareListenSocket(listenSocket);
      } catch (error) {
        return { success: false, error: (error as Error).message };
      }
    } else {
      const availability = await checkLocalPortAvailable(
        bindHost,
        sourcePort,
        netImpl,
      );
      if (!availability.available) {
        return {
          success: false,
          error: availability.error || "Port is already in use",
        };
      }
    }

    const sockets = new Set<Socket>();
    const connection: C2STunnel = { ...tunnelConfig, name, mode };
    const server = netImpl.createServer(
      background.bind((socket: Socket) => {
        if (!runtimes.get(name)?.status.connected) {
          socket.destroy();
          return;
        }
        sockets.add(socket);
        socket.on("close", () => sockets.delete(socket));
        if (mode === "dynamic") handleDynamicConnection(connection, socket);
        else handleLocalConnection(connection, socket);
      }),
    );

    runtimes.set(name, {
      server,
      sockets,
      mode,
      bindHost,
      sourcePort,
      listenSocket,
      status: { connected: false, status: "CONNECTING" },
    });

    return new Promise((resolve) => {
      server.once("error", (error) => {
        runtimes.delete(name);
        log(`[c2s] failed to listen for ${name}:`, error.message);
        emit();
        resolve({ success: false, error: error.message });
      });
      const listening = () => {
        log(
          `[c2s] listening for ${name} on ${listenSocket ?? `${bindHost}:${sourcePort}`}`,
        );
        if (listenSocket) {
          lockListenSocket(listenSocket).catch((error: Error) => {
            setError(name, error.message);
            server.close();
          });
        }
        setStatus(name, {
          connected: false,
          status: "CONNECTING",
          reason: "Verifying endpoint SSH connection",
        });

        const runtime = runtimes.get(name);
        const fixed =
          mode !== "dynamic" && !socketOf(tunnelConfig.targetSocket);
        void testRelay(
          connection,
          fixed ? remoteAddress(tunnelConfig) : undefined,
          fixed ? Number(tunnelConfig.endpointPort) : undefined,
          runtime,
        )
          .then((result) => {
            if (runtimes.get(name) !== runtime) return;
            if (result.success) {
              setStatus(name, { connected: true, status: "CONNECTED" });
            } else {
              setError(
                name,
                (result as { error?: string }).error ||
                  "Endpoint SSH connection failed",
              );
            }
          })
          .catch((error: Error) => {
            if (runtimes.get(name) === runtime) {
              setError(name, error.message || "Endpoint SSH connection failed");
            }
          });

        resolve({ success: true, tunnelName: name });
      };
      // listen-host-ok: a socket file in the Termix sockets folder, not a port
      if (listenSocket) server.listen(listenSocket, listening);
      // listen-host-ok: a tunnel binds the address the user picked
      else server.listen({ host: bindHost, port: sourcePort }, listening);
    });
  }

  /** Whether a running tunnel's port on this computer serves web pages. */
  async function webScheme(name: string): Promise<WebScheme | null> {
    const runtime = runtimes.get(name);
    if (!runtime?.status.connected || runtime.mode === "dynamic") return null;
    const port =
      runtime.mode === "remote" ? runtime.targetPort : runtime.sourcePort;
    if (!port) return null;
    return guessScheme(openTcp(dialAddress(runtime.bindHost), port));
  }

  async function stop(name: string): Promise<{ success: true }> {
    const runtime = runtimes.get(name);
    if (!runtime) return { success: true };

    setStatus(name, { connected: false, status: "DISCONNECTING" });
    runtime.authSocket?.close();

    return new Promise((resolve) => {
      if (typeof runtime.close === "function") {
        runtime.close();
        runtimes.delete(name);
        emit();
        resolve({ success: true });
        return;
      }

      for (const socket of runtime.sockets) (socket as Socket).destroy();
      runtime.server?.close(() => {
        runtimes.delete(name);
        emit();
        resolve({ success: true });
      });
    });
  }

  function stopAll(): void {
    for (const [name, runtime] of [...runtimes.entries()]) {
      try {
        runtime.authSocket?.close();
        if (typeof runtime.close === "function") {
          runtime.close();
        } else {
          for (const socket of runtime.sockets) (socket as Socket).destroy();
          runtime.server?.close();
        }
      } catch (error) {
        log(`[c2s] failed to stop tunnel ${name}:`, (error as Error).message);
      }
      runtimes.delete(name);
    }
    emit();
  }

  async function startAutoStart(
    tunnels: C2STunnel[],
  ): Promise<{ success: boolean; started: number; errors: string[] }> {
    const errors: string[] = [];
    let started = 0;
    for (let index = 0; index < tunnels.length; index += 1) {
      const tunnel = tunnels[index];
      if (!tunnel?.autoStart) continue;
      const result = await start(tunnel, index);
      if (result.success) started += 1;
      else {
        errors.push(
          (result as { error?: string }).error ||
            "Failed to start client tunnel",
        );
      }
    }
    return { success: errors.length === 0, started, errors };
  }

  return {
    start,
    test,
    stop,
    stopAll,
    startAutoStart,
    statuses,
    webScheme,
    /** Whether a running client tunnel already holds this local address. */
    ownsListener: (bindHost: string, port: number) =>
      [...runtimes.values()].some(
        (runtime) =>
          runtime.bindHost === bindHost && runtime.sourcePort === port,
      ),
    /** Exposed for tests. */
    openRelay,
    testRelay,
    runtimes,
  };
}

export type C2SRuntime = ReturnType<typeof createC2SRuntime>;
