import type { Duplex } from "node:stream";
import type { ClientChannel } from "ssh2";
import type { WebSocket } from "ws";
import { createC2SConnections } from "./c2s-connections.js";
import type { TunnelMode } from "./types.js";
import {
  bindForwardIn,
  bindSocketIn,
  forwardOut,
  forwardOutSocket,
  onSocketConnection,
  unbindForwardIn,
  unbindSocketIn,
} from "./ssh-primitives.js";
import { isSocketPath, socketOf } from "../../../types/tunnels/sockets.js";
import { getTunnelMode } from "./utils.js";
import { eq } from "drizzle-orm";
import { hosts } from "../../database/db/schema.js";
import type { FeatureContext } from "../types.js";
import { getErrorMessage } from "../../utils/error-message.js";

/** What the desktop app sends in the first message on the relay socket. */
interface C2SRelayTunnel {
  name?: string;
  sessionId?: string;
  mode?: TunnelMode;
  tunnelType?: "local" | "remote";
  localAddress?: string;
  remoteAddress?: string;
  bindHost?: string;
  targetHost?: string;
  sourceHostId?: number;
  sourceHostSyncId?: string;
  sourcePort?: number;
  endpointPort?: number;
  listenSocket?: string;
  targetSocket?: string;
}

interface C2SOpenMessage {
  type: "open" | "test";
  keepAlive?: boolean;
  tunnelConfig?: C2SRelayTunnel;
  targetHost?: string;
  targetPort?: number;
}

const WS_HIGH_WATERMARK = 1024 * 1024;
const WS_LOW_WATERMARK = 256 * 1024;
const STREAM_WRITE_LIMIT = 8 * 1024 * 1024;
const RELAY_PING_MS = 25_000;
const MISSED_PINGS = 3;

/**
 * A tunnel's sockets can sit idle for a long time, and a reverse proxy in
 * front of Termix may drop an idle WebSocket (often after 60 or 100s), which
 * took the whole client tunnel down. A ping counts as traffic. A desktop that
 * went away without a goodbye stops answering, and its remote port must not
 * stay taken on the host.
 */
export function keepRelayAlive(ws: WebSocket, intervalMs = RELAY_PING_MS) {
  let unanswered = 0;
  ws.on("pong", () => {
    unanswered = 0;
  });
  const timer = setInterval(() => {
    if (ws.readyState !== 1) return;
    // A paused socket reads no pongs.
    if (ws.isPaused) unanswered = 0;
    else if (unanswered >= MISSED_PINGS) {
      ws.terminate();
      return;
    }
    unanswered++;
    ws.ping();
  }, intervalMs);
  timer.unref?.();
  ws.once("close", () => clearInterval(timer));
}

/**
 * Names the address the endpoint host failed to reach. An empty remote
 * address means 127.0.0.1 on the endpoint host, which only works for a
 * service running on that host itself.
 */
function withTarget(error: unknown, host: string, port: number): Error {
  const message = getErrorMessage(error);
  return new Error(`${message} (target ${host}:${port})`);
}

function withSocket(error: unknown, path: string): Error {
  const message = getErrorMessage(error);
  return new Error(`${message} (socket ${path})`);
}

function sendC2SError(ws: WebSocket, message: string): void {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify({ type: "error", error: message }));
  }
}

function describeC2SRelayError(error: unknown): string {
  const message = getErrorMessage(error);
  const lower = message.toLowerCase();

  if (
    lower.includes("administratively prohibited") ||
    lower.includes("forwarding disabled") ||
    lower.includes("open failed")
  ) {
    return `SSH forwarding was rejected by the endpoint server: ${message}`;
  }
  if (
    lower.includes("address already in use") ||
    lower.includes("unable to bind") ||
    lower.includes("bind")
  ) {
    return `Remote port is not available on the endpoint server: ${message}`;
  }
  if (
    lower.includes("name or service not known") ||
    lower.includes("enotfound") ||
    lower.includes("econnrefused") ||
    lower.includes("connection refused") ||
    lower.includes("no route to host") ||
    lower.includes("network is unreachable")
  ) {
    return `Tunnel target is not reachable from the endpoint host: ${message}`;
  }

  return message || "Failed to open relay";
}

function isDoneSending(text: string): boolean {
  try {
    return (JSON.parse(text) as { type?: string }).type === "end";
  } catch {
    return false;
  }
}

function pauseForBackpressure(ws: WebSocket, source?: Duplex): void {
  if (!source || ws.bufferedAmount <= WS_HIGH_WATERMARK) return;

  source.pause();
  const resumeTimer = setInterval(() => {
    if (
      ws.readyState !== 1 ||
      source.destroyed ||
      ws.bufferedAmount <= WS_LOW_WATERMARK
    ) {
      clearInterval(resumeTimer);
      if (ws.readyState === 1 && !source.destroyed) source.resume();
    }
  }, 25);
}

function sendMessage(
  ws: WebSocket,
  message: Record<string, unknown>,
  source?: Duplex,
): void {
  if (ws.readyState !== 1) return;
  ws.send(JSON.stringify(message), (error) => {
    if (error && source && !source.destroyed) source.destroy(error);
  });
  pauseForBackpressure(ws, source);
}

function writeRemoteChunk(
  target: Duplex,
  chunk: Buffer,
  ws: WebSocket,
  closeTarget: () => void,
): void {
  if (!target || target.destroyed) return;
  if (target.writableLength > STREAM_WRITE_LIMIT) {
    closeTarget();
    return;
  }
  if (!target.write(chunk) && !ws.isPaused) {
    ws.pause();
    // A stream that closes never drains, and the relay must not stay paused.
    const resume = () => {
      target.off("drain", resume);
      target.off("close", resume);
      if (ws.readyState === 1) ws.resume();
    };
    target.once("drain", resume);
    target.once("close", resume);
  }
}

/**
 * The host a client tunnel runs through. A desktop app synced with this
 * server knows the host by its sync id, since numeric ids differ between the
 * two databases, and must never fall back to a numeric id that could point
 * at a different machine here.
 */
export async function resolveC2SSourceHostId(
  tunnel: Pick<C2SRelayTunnel, "sourceHostId" | "sourceHostSyncId">,
  findHostIdBySyncId: (syncId: string) => Promise<number | null>,
): Promise<number> {
  const syncId = tunnel.sourceHostSyncId?.trim();
  if (syncId) {
    const hostId = await findHostIdBySyncId(syncId);
    if (!hostId) {
      throw new Error("Endpoint SSH host was not found on the remote server");
    }
    return hostId;
  }

  if (!tunnel.sourceHostId) throw new Error("Endpoint SSH host is required");
  return tunnel.sourceHostId;
}

function address(value: unknown, fallback: string): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed || fallback;
}

interface ResolvedRelay {
  name: string;
  sessionId?: string;
  hostId: number;
  mode: TunnelMode;
  remoteAddress: string;
  sourcePort: number;
  endpointPort: number;
  /** The socket on the SSH host, when that end is one. */
  hostSocket?: string;
}

/** The end of the tunnel that is on the SSH host. The other is the desktop's. */
function hostSocketOf(
  tunnel: C2SRelayTunnel,
  mode: TunnelMode,
): string | undefined {
  const path = socketOf(
    mode === "remote"
      ? tunnel.listenSocket
      : mode === "local"
        ? tunnel.targetSocket
        : undefined,
  );
  if (path && !isSocketPath(path)) {
    throw new Error("The socket path must be absolute");
  }
  return path;
}

/**
 * The client tunnel relay: the desktop app listens locally and streams each
 * connection over this socket, and the server forwards it through one of the
 * user's hosts. Runs as the socket's user for every host lookup and connect.
 */
export function createC2SRelay(ctx: FeatureContext) {
  let streamCounter = 0;
  const connectSource = createC2SConnections(ctx);

  async function findHostIdBySyncId(syncId: string): Promise<number | null> {
    const rows = await ctx.db
      .client()
      .select({ id: hosts.id })
      .from(hosts)
      .where(eq(hosts.syncId, syncId))
      .limit(1);
    return rows[0]?.id ?? null;
  }

  async function resolve(tunnel: C2SRelayTunnel): Promise<ResolvedRelay> {
    const hostId = await resolveC2SSourceHostId(tunnel, findHostIdBySyncId);
    const access = await ctx.hosts.checkAccess(hostId, "connect");
    if (!access.hasAccess) throw new Error("Access denied to this host");

    const mode = getTunnelMode({
      mode: tunnel.mode,
      tunnelType: tunnel.tunnelType,
    });
    return {
      hostSocket: hostSocketOf(tunnel, mode),
      name: tunnel.name || `c2s:${hostId}`,
      hostId,
      sessionId: tunnel.sessionId,
      mode,
      remoteAddress: address(
        tunnel.remoteAddress,
        address(tunnel.targetHost, "127.0.0.1"),
      ),
      sourcePort: Number(tunnel.sourcePort) || 0,
      endpointPort: Number(tunnel.endpointPort) || 0,
    };
  }

  async function openRemote(ws: WebSocket, relay: ResolvedRelay) {
    const bindHost = relay.remoteAddress;
    const bindPort = relay.sourcePort;
    const socketPath = relay.hostSocket;
    if (
      !socketPath &&
      (!Number.isInteger(bindPort) || bindPort < 1 || bindPort > 65535)
    ) {
      throw new Error("Invalid remote port");
    }

    const source = await connectSource(ws, relay.hostId, relay.sessionId);
    const sourceClient = source.client;
    let actualPort = 0;
    try {
      if (socketPath) await bindSocketIn(sourceClient, socketPath);
      else actualPort = await bindForwardIn(sourceClient, bindHost, bindPort);
    } catch (error) {
      source.dispose();
      throw error;
    }

    const unbind = () => {
      if (socketPath) unbindSocketIn(sourceClient, socketPath, ctx.log);
      else void unbindForwardIn(sourceClient, bindHost, actualPort, ctx.log);
    };
    if (ws.readyState !== 1) {
      unbind();
      source.dispose();
      return;
    }
    const streams = new Map<string, Duplex>();
    let closed = false;

    const closeStream = (streamId: string, flush = false) => {
      const stream = streams.get(streamId);
      if (!stream) return;
      streams.delete(streamId);
      try {
        if (flush) stream.end(() => stream.destroy());
        else stream.destroy();
      } catch {
        // Already gone.
      }
    };

    const close = () => {
      if (closed) return;
      closed = true;
      stopListening();
      sourceClient.off("close", onSourceClose);
      sourceClient.off("error", onSourceError);
      for (const streamId of [...streams.keys()]) closeStream(streamId);
      unbind();
      source.dispose();
    };

    // The SSH connection is shared by every tunnel in the desktop session,
    // so a forward for another tunnel's port is left to that tunnel.
    const take = (accept: () => Duplex) => {
      const inbound = accept();
      const streamId = `${Date.now()}-${++streamCounter}`;
      streams.set(streamId, inbound);
      sendMessage(ws, { type: "connection", streamId });

      inbound.on("data", (chunk: Buffer) => {
        sendMessage(
          ws,
          { type: "data", streamId, data: chunk.toString("base64") },
          inbound,
        );
      });
      // Done sending, but maybe still waiting for an answer.
      inbound.on("end", () => sendMessage(ws, { type: "end", streamId }));
      inbound.on("close", () => {
        streams.delete(streamId);
        sendMessage(ws, { type: "close", streamId });
      });
      inbound.on("error", (error: Error) => {
        streams.delete(streamId);
        sendMessage(ws, { type: "close", streamId, error: error.message });
      });
    };
    let stopListening: () => void;
    if (socketPath) {
      stopListening = onSocketConnection(sourceClient, socketPath, take);
    } else {
      const onTcp = (info: { destPort: number }, accept: () => Duplex) => {
        if (info.destPort === actualPort) take(accept);
      };
      sourceClient.on("tcp connection", onTcp);
      stopListening = () => {
        sourceClient.off("tcp connection", onTcp);
      };
    }

    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      try {
        const message = JSON.parse(data.toString()) as {
          type?: string;
          streamId?: string;
          data?: string;
        };
        if (!message.streamId) return;
        const streamId = message.streamId;
        if (message.type === "data" && message.data) {
          const stream = streams.get(streamId);
          if (stream) {
            writeRemoteChunk(
              stream,
              Buffer.from(message.data, "base64"),
              ws,
              () => closeStream(streamId),
            );
          }
        } else if (message.type === "close") {
          closeStream(streamId, true);
        }
      } catch (error) {
        ctx.log.warn(
          `Invalid client tunnel relay message for ${relay.name}: ${getErrorMessage(
            error,
          )}`,
        );
      }
    });

    ws.on("close", close);
    ws.on("error", close);
    function onSourceClose() {
      if (ws.readyState === 1) ws.close();
    }
    function onSourceError(error: Error) {
      sendMessage(ws, { type: "error", error: error.message });
      if (ws.readyState === 1) ws.close();
    }
    sourceClient.on("close", onSourceClose);
    sourceClient.on("error", onSourceError);

    ctx.log.info(
      `Client tunnel ${relay.name} bound ${socketPath ?? `${bindHost}:${actualPort}`} on host ${relay.hostId}`,
    );
    sendMessage(ws, { type: "ready", bindHost, bindPort: actualPort });
  }

  async function open(ws: WebSocket, message: C2SOpenMessage): Promise<void> {
    const relay = await resolve(message.tunnelConfig ?? {});
    if (relay.mode === "remote") {
      await openRemote(ws, relay);
      return;
    }

    const targetHost =
      relay.mode === "dynamic" ? message.targetHost : relay.remoteAddress;
    const targetPort =
      relay.mode === "dynamic"
        ? Number(message.targetPort)
        : relay.endpointPort;
    const socketPath = relay.hostSocket;
    if (
      !socketPath &&
      (!targetHost || !Number.isInteger(targetPort) || targetPort < 1)
    ) {
      throw new Error("Invalid client tunnel target");
    }

    const source = await connectSource(ws, relay.hostId, relay.sessionId);
    let outbound: ClientChannel;
    try {
      outbound = socketPath
        ? await forwardOutSocket(source.client, socketPath)
        : await forwardOut(source.client, targetHost!, targetPort);
    } catch (error) {
      source.dispose();
      throw socketPath
        ? withSocket(error, socketPath)
        : withTarget(error, targetHost!, targetPort);
    }

    if (ws.readyState !== 1) {
      outbound.destroy();
      source.dispose();
      return;
    }
    const close = () => {
      try {
        outbound.destroy();
      } catch {
        // Already gone.
      }
      source.dispose();
    };

    outbound.on("data", (chunk: Buffer) => {
      if (ws.readyState !== 1) return;
      ws.send(chunk);
      pauseForBackpressure(ws, outbound);
    });
    outbound.on("close", () => {
      if (ws.readyState === 1) ws.close();
    });
    // The target can half-close the channel (for example an HTTP server
    // dropping an idle keep-alive connection) without the channel emitting
    // "close" right away. Forward that EOF so the desktop client closes its
    // local socket instead of reusing a connection that will never answer.
    outbound.on("end", () => {
      if (ws.readyState === 1) ws.close();
    });
    outbound.on("error", () => {
      if (ws.readyState === 1) ws.close();
    });
    ws.on("close", close);
    ws.on("error", close);
    ws.on("message", (data, isBinary) => {
      if (!isBinary) {
        // The program on the desktop is done sending but still listens.
        if (isDoneSending(data.toString())) outbound.end();
        return;
      }
      const chunk = Buffer.isBuffer(data)
        ? data
        : Array.isArray(data)
          ? Buffer.concat(data)
          : Buffer.from(data as ArrayBuffer);
      writeRemoteChunk(outbound, chunk, ws, () => ws.close());
    });

    ws.send(JSON.stringify({ type: "ready", halfClose: true }));
  }

  async function test(ws: WebSocket, message: C2SOpenMessage): Promise<void> {
    const relay = await resolve(message.tunnelConfig ?? {});
    const source = await connectSource(ws, relay.hostId, relay.sessionId);
    try {
      if (relay.mode === "remote" && relay.hostSocket) {
        await bindSocketIn(source.client, relay.hostSocket);
        unbindSocketIn(source.client, relay.hostSocket);
      } else if (relay.mode === "local" && relay.hostSocket) {
        const path = relay.hostSocket;
        const outbound = await forwardOutSocket(source.client, path).catch(
          (error: unknown) => {
            throw withSocket(error, path);
          },
        );
        outbound.destroy();
      } else if (relay.mode === "remote") {
        const bindPort = relay.sourcePort;
        if (!Number.isInteger(bindPort) || bindPort < 1 || bindPort > 65535) {
          throw new Error("Invalid remote port");
        }
        const actualPort = await bindForwardIn(
          source.client,
          relay.remoteAddress,
          bindPort,
        );
        // The tunnel starts right after its test, on the same port.
        await unbindForwardIn(source.client, relay.remoteAddress, actualPort);
      } else if (relay.mode === "local") {
        if (!Number.isInteger(relay.endpointPort) || relay.endpointPort < 1) {
          throw new Error("Invalid remote target port");
        }
        const outbound = await forwardOut(
          source.client,
          relay.remoteAddress,
          relay.endpointPort,
        ).catch((error: unknown) => {
          throw withTarget(error, relay.remoteAddress, relay.endpointPort);
        });
        outbound.destroy();
      }
      sendMessage(ws, { type: "ready" });
    } finally {
      if (!message.keepAlive) source.dispose();
    }
  }

  /** The ctx.ws.route handler. Core has already authenticated the socket. */
  return function handleConnection(ws: WebSocket, userId: string): void {
    let opened = false;
    keepRelayAlive(ws);

    ws.on("error", (error: Error) => {
      ctx.log.warn(`Client tunnel relay socket error: ${error.message}`);
    });

    ws.once("message", (raw) => {
      void ctx
        .asUser(userId, async () => {
          if (!(await ctx.rbac.has("use"))) {
            throw new Error("Access denied");
          }
          const message = JSON.parse(raw.toString()) as C2SOpenMessage;
          if (message.type !== "open" && message.type !== "test") {
            throw new Error("Invalid client tunnel relay request");
          }
          opened = true;
          if (message.type === "test") await test(ws, message);
          else await open(ws, message);
        })
        .catch((error: unknown) => {
          const message = describeC2SRelayError(error);
          ctx.log.warn(`Failed to open client tunnel relay: ${message}`);
          sendC2SError(ws, message);
          ws.close();
        });
    });

    ws.on("close", () => {
      if (!opened) ctx.log.debug("Client tunnel relay closed before opening");
    });
  };
}
