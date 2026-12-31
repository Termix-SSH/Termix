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
  remoteAddress,
  tunnelMode,
  tunnelName as nameOf,
  type C2SFailure,
  type C2STunnel,
} from "./addresses.js";
import {
  startRemote,
  type RemoteContext,
  type Runtime,
  type StartResult,
  type TunnelStatus,
} from "./remote.js";
import { checkConnection } from "./streams.js";
import { createConnections } from "./connections.js";
import { createReconnects } from "./reconnect.js";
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
import { webSocketAgent } from "../../../network/proxy-socket-agent.js";
import { socketOf } from "../../../../types/tunnels/sockets.js";

/** What the desktop knows about the server it is linked to. */
export interface LinkInfo {
  serverUrl: string;
  token: string | null;
  headers: Record<string, string>;
  allowInvalidCertificate: boolean;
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

const PING_MS = 25_000;
const MISSED_PINGS = 3;
const TEST_TIMEOUT_MS = 180_000;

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
// the tunnel. Pings count as traffic, and a server that stops answering them
// is gone, so the socket is closed for the tunnel to try again.
export function keepSocketAlive(ws: WebSocket, intervalMs = PING_MS): void {
  let unanswered = 0;
  ws.on("pong", () => {
    unanswered = 0;
  });
  const timer = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) return;
    // A paused socket reads no pongs.
    if (ws.isPaused) unanswered = 0;
    else if (unanswered >= MISSED_PINGS) return ws.terminate();
    unanswered++;
    ws.ping();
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

  const reconnects = createReconnects();
  const starting = new Map<string, Promise<StartResult>>();
  const { openRelay, handleDynamic, handleLocal } = createConnections({
    openSocket,
    log,
    setError,
  });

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
      : new WebSocket(target.url, {
          ...options,
          agent: await webSocketAgent(target.url),
        });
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
      let connected = false;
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
            connected = true;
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
        if (runtime && !runtime.stopped && runtime.authSocket === ws) {
          if (runtimes.get(tunnel.name as string) === runtime) {
            const reason = relayError || "Endpoint SSH connection closed";
            if (connected && runtime.lost) runtime.lost(reason);
            else setError(tunnel.name as string, reason);
          }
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

  /** A remote tunnel, which comes back by itself after a drop. */
  function startRemoteTunnel(
    tunnel: C2STunnel,
    index: number,
  ): Promise<StartResult> {
    const name = nameOf(tunnel, index);
    const lost = (reason: string) => {
      const dropped = runtimes.get(name);
      if (!dropped) return;
      // Its row stays while it waits, with nothing open behind it.
      const waiting: Runtime = {
        ...dropped,
        ws: undefined,
        sockets: new Map(),
        close: () => {},
        waiting: true,
      };
      runtimes.set(name, waiting);
      void reconnects.run({
        name,
        tunnel,
        reason,
        show: (status) => {
          waiting.status = status;
          runtimes.set(name, waiting);
          emit();
        },
        attempt: () => startRemote({ ...remoteContext, lost }, tunnel, index),
      });
    };
    return startRemote({ ...remoteContext, lost }, tunnel, index);
  }

  /** Why the listener's place can not be used, or its socket file. */
  function listenPlace(
    tunnel: C2STunnel,
    mode: string,
    sourcePort: number,
  ): { socket?: string; error?: string } {
    const wanted = socketOf(tunnel.listenSocket);
    if (wanted && mode !== "dynamic") {
      try {
        return { socket: listenSocketPath(wanted) };
      } catch (error) {
        return { error: (error as Error).message };
      }
    }
    const valid =
      Number.isInteger(sourcePort) && sourcePort >= 1 && sourcePort <= 65535;
    return valid ? {} : { error: "Invalid local port" };
  }

  /** Why nothing else may listen there, or null. */
  async function placeTaken(
    bindHost: string,
    sourcePort: number,
    listenSocket: string | undefined,
  ): Promise<string | null> {
    for (const runtime of runtimes.values()) {
      if (
        runtime.mode !== "remote" &&
        (listenSocket
          ? runtime.listenSocket === listenSocket
          : runtime.bindHost === bindHost && runtime.sourcePort === sourcePort)
      ) {
        return `Another client tunnel already uses ${listenSocket ?? `${bindHost}:${sourcePort}`}`;
      }
    }
    if (listenSocket) {
      try {
        await prepareListenSocket(listenSocket);
        return null;
      } catch (error) {
        return (error as Error).message;
      }
    }
    const availability = await checkLocalPortAvailable(
      bindHost,
      sourcePort,
      netImpl,
    );
    return availability.available
      ? null
      : availability.error || "Port is already in use";
  }

  /** Checks the way through the server, and keeps checking it after a drop. */
  function verify(
    name: string,
    tunnel: C2STunnel,
    connection: C2STunnel,
  ): void {
    const runtime = runtimes.get(name);
    if (!runtime) return;
    const fixed =
      connection.mode !== "dynamic" && !socketOf(connection.targetSocket);
    const current = () => runtimes.get(name) === runtime;
    const attempt = async () => {
      const result = (await testRelay(
        connection,
        fixed ? remoteAddress(connection) : undefined,
        fixed ? Number(connection.endpointPort) : undefined,
        runtime,
      )) as { success: boolean; error?: string };
      if (result.success && current()) {
        setStatus(name, { connected: true, status: "CONNECTED" });
      }
      return result;
    };
    runtime.lost = (reason) =>
      void reconnects.run({
        name,
        tunnel,
        reason,
        attempt,
        show: (status) => {
          if (current()) setStatus(name, status);
        },
      });
    const failed = (reason?: string) => {
      if (current()) {
        setError(name, reason || "Endpoint SSH connection failed");
      }
    };
    void attempt()
      .then((result) => {
        if (!result.success) failed(result.error);
      })
      .catch((error: Error) => failed(error.message));
  }

  async function start(tunnel: C2STunnel, index = 0): Promise<StartResult> {
    const resolved = await resolveSourceHost(tunnel);
    const name = nameOf(resolved, index);
    // Two presses of Start must not open it twice.
    const pending = starting.get(name);
    if (pending) return pending;
    const operation = startResolved(resolved, index).finally(() =>
      starting.delete(name),
    );
    starting.set(name, operation);
    return operation;
  }

  async function startResolved(
    resolved: C2STunnel,
    index: number,
  ): Promise<StartResult> {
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

    // Starting it by hand takes over from a retry that is waiting.
    // It also tries a failed one again, from the start.
    const existing = runtimes.get(name);
    if (existing?.waiting || existing?.status.status === "ERROR") {
      await stop(name);
    }
    if (mode === "remote") return startRemoteTunnel(resolved, index);
    if (!resolved.sourceHostId) {
      return { success: false, error: "Endpoint SSH host is required" };
    }
    const place = listenPlace(resolved, mode, sourcePort);
    if (place.error) return { success: false, error: place.error };
    const listenSocket = place.socket;

    if (runtimes.get(name)) return { success: true, tunnelName: name };
    const taken = await placeTaken(bindHost, sourcePort, listenSocket);
    if (taken) return { success: false, error: taken };

    return listen(name, resolved, {
      ...tunnelConfig,
      name,
      mode,
    });
  }

  function listen(
    name: string,
    tunnel: C2STunnel,
    connection: C2STunnel,
  ): Promise<StartResult> {
    const mode = tunnelMode(connection);
    const bindHost = localAddress(connection);
    const listenSocket = socketOf(tunnel.listenSocket)
      ? listenPlace(tunnel, mode, 0).socket
      : undefined;
    const sourcePort = listenSocket ? 0 : Number(tunnel.sourcePort);
    const sockets = new Set<Socket>();
    const server = netImpl.createServer(
      // Half open, so a program that only stops sending still gets its answer.
      { allowHalfOpen: true },
      background.bind((socket: Socket) => {
        if (!runtimes.get(name)?.status.connected) {
          socket.destroy();
          return;
        }
        sockets.add(socket);
        socket.on("close", () => sockets.delete(socket));
        socket.on("error", () => socket.destroy());
        if (mode === "dynamic") handleDynamic(connection, socket);
        else handleLocal(connection, socket);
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
        verify(name, tunnel, connection);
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
    reconnects.cancel(name);
    const runtime = runtimes.get(name);
    if (!runtime) return { success: true };

    runtime.stopped = true;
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
    reconnects.cancelAll();
    for (const [name, runtime] of [...runtimes.entries()]) {
      runtime.stopped = true;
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
