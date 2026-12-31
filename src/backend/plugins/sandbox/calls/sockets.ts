import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { getActorSessionId, getActorTrail } from "../../actor.js";
import { type SpecialCtx, type NodeReadable, pump } from "../bridge-values.js";
import { safeHeaders } from "../http-headers.js";
import { BridgeCore } from "../bridge-core.js";

/** Shortest gap between pings a plugin may ask of the browser. */
const PING_GAP_MS = 1_000;
export const SOCKET_TOKEN_MS = 60 * 60 * 1000;
/** Minimum interval between activity/token refreshes on busy sockets. */
export const SOCKET_TOUCH_INTERVAL_MS = 30_000;

interface WsConnection {
  userId: string;
  socket: import("ws").WebSocket;
  request: { url?: string; headers?: Record<string, unknown> };
  clientIp: string;
  requestOrigin: string;
  apiKeyId?: string;
  isDataUnlocked?: () => boolean | Promise<boolean>;
}

/**
 * A control message from the plugin's side of a socket instead of data. A
 * ping checks the browser is still there, at most once a second; the pong
 * goes back to the plugin. True when the chunk was one.
 */
export function socketControl(
  chunk: { c?: unknown },
  ws: { ping: () => void },
  state: { lastPing: number },
  now = Date.now(),
): boolean {
  if (chunk.c === undefined) return false;
  if (chunk.c === "ping" && now - state.lastPing >= PING_GAP_MS) {
    state.lastPing = now;
    ws.ping();
  }
  return true;
}

/** Codes a server may send in a close frame (RFC 6455 and the IANA list). */
export function validCloseCode(code: unknown): number {
  const n = Number(code);
  if (!Number.isInteger(n)) return 1000;
  if ((n >= 1000 && n <= 1003) || (n >= 1007 && n <= 1014)) return n;
  return n >= 3000 && n <= 4999 ? n : 1000;
}

export function installSocketCalls(bridge: BridgeCore): void {
  const endpoint = bridge.endpoint;
  const ctx = bridge.ctx as unknown as SpecialCtx;

  // WebSockets: core owns the socket; the child gets a message stream.
  endpoint.handle("ws.route", ([routePath, options]) => {
    const path = String(routePath);
    bridge.wsHandlers.add(path);
    ctx.ws.route(
      path,
      (connection: WsConnection) => openSocket(bridge, path, connection),
      options,
    );
    return true;
  });

  // Raw upgrades: core keeps the TCP socket and moves its bytes.
  endpoint.handle("ws.upgrade", ([routePath, options]) => {
    const path = String(routePath);
    ctx.ws.upgrade(
      path,
      (
        request: IncomingMessage,
        socket: Duplex,
        head: Buffer,
        userId: string,
      ) => void openRawUpgrade(bridge, path, request, socket, head, userId),
      options,
    );
    return true;
  });
}

/** Refreshes a socket's token and activity at most once per interval. */
function socketToucher(bridge: BridgeCore, token: string): () => void {
  let lastTouch = -Infinity;
  return () => {
    const now = Date.now();
    if (now - lastTouch < SOCKET_TOUCH_INTERVAL_MS) return;
    lastTouch = now;
    bridge.tokens.touch(token, SOCKET_TOKEN_MS);
    bridge.touch("socket");
  };
}

async function openSocket(
  bridge: BridgeCore,
  path: string,
  connection: WsConnection,
): Promise<void> {
  const token = bridge.tokens.mint({
    pluginId: bridge.pluginId,
    userId: connection.userId ?? "",
    sessionId: getActorSessionId(),
    trail: getActorTrail(),
    kind: "socket",
    ttlMs: SOCKET_TOKEN_MS,
  });
  const ws = connection.socket;
  const port = bridge.endpoint.openStream();
  const touchSocket = socketToucher(bridge, token);
  bridge.sockets.set(port.sid, ws);
  bridge.clientSockets++;
  let socketClosed = false;
  const releaseSocket = () => {
    if (socketClosed) return;
    socketClosed = true;
    bridge.clientSockets = Math.max(0, bridge.clientSockets - 1);
    bridge.sockets.delete(port.sid);
    bridge.tokens.revoke(token);
  };
  ws.on("message", (data: Buffer, isBinary: boolean) => {
    touchSocket();
    if (!port.write({ d: isBinary ? data : data.toString(), b: isBinary })) {
      ws.pause();
      port.once("drain", () => ws.resume());
    }
  });
  const control = { lastPing: 0 };
  ws.on("pong", () => {
    touchSocket();
    port.write({ c: "pong" });
  });
  port.on(
    "data",
    (chunk: { d: Uint8Array | string; b: boolean; c?: unknown }) => {
      if (ws.readyState !== ws.OPEN) return;
      if (socketControl(chunk, ws, control)) return;
      touchSocket();
      ws.send(chunk.d, { binary: chunk.b });
      if (ws.bufferedAmount > 1024 * 1024) {
        port.pause();
        const check = setInterval(() => {
          if (ws.bufferedAmount < 256 * 1024 || ws.readyState !== ws.OPEN) {
            clearInterval(check);
            port.resume();
          }
        }, 10);
      }
    },
  );
  port.on(
    "remote-end",
    (meta: { code?: number; reason?: string } | undefined) => {
      if (ws.readyState === ws.OPEN) {
        ws.close(
          validCloseCode(meta?.code),
          String(meta?.reason ?? "").slice(0, 120),
        );
      }
    },
  );
  port.on("error", () => {
    if (ws.readyState === ws.OPEN) ws.close(1011);
  });
  port.once("close", () => {
    if (ws.readyState === ws.OPEN) ws.close();
  });
  ws.on("close", (code: number, reason: Buffer) => {
    releaseSocket();
    port.endMeta = { code, reason: reason.toString() };
    port.end();
  });
  ws.on("error", () => port.destroy());
  let unlocked = true;
  try {
    unlocked = (await connection.isDataUnlocked?.()) !== false;
  } catch {
    unlocked = true;
  }
  try {
    await bridge.endpoint.callWithToken(token, "ws.open", [
      path,
      {
        userId: connection.userId ?? "",
        clientIp: connection.clientIp,
        requestOrigin: connection.requestOrigin,
        apiKeyId: connection.apiKeyId,
        request: {
          url: connection.request?.url,
          headers: safeHeaders(connection.request?.headers ?? {}),
        },
        unlocked,
      },
      port,
    ]);
  } catch (error) {
    releaseSocket();
    if (ws.readyState === ws.OPEN) ws.close(1011);
    throw error;
  }
}

async function openRawUpgrade(
  bridge: BridgeCore,
  path: string,
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  userId: string,
): Promise<void> {
  const token = bridge.tokens.mint({
    pluginId: bridge.pluginId,
    userId: userId ?? "",
    sessionId: getActorSessionId(),
    trail: getActorTrail(),
    kind: "socket",
    ttlMs: SOCKET_TOKEN_MS,
  });
  const port = bridge.endpoint.openStream();
  const touchSocket = socketToucher(bridge, token);
  bridge.clientSockets++;
  let socketClosed = false;
  const releaseSocket = () => {
    if (socketClosed) return;
    socketClosed = true;
    bridge.clientSockets = Math.max(0, bridge.clientSockets - 1);
    bridge.tokens.revoke(token);
  };
  pump(socket as unknown as NodeReadable, port, touchSocket);
  port.on("data", (chunk: Uint8Array) => {
    touchSocket();
    if (!socket.write(chunk)) {
      port.pause();
      socket.once("drain", () => port.resume());
    }
  });
  port.on("remote-end", () => socket.end());
  port.on("error", () => socket.destroy());
  port.once("close", () => {
    if (!socket.destroyed && !socket.writableEnded) socket.end();
  });
  socket.on("end", () => port.end());
  socket.on("close", () => {
    port.destroy();
    releaseSocket();
  });
  socket.on("error", () => port.destroy());
  try {
    await bridge.endpoint.callWithToken(token, "ws.upgrade", [
      path,
      {
        method: request.method,
        url: request.url,
        headers: safeHeaders(request.headers as Record<string, unknown>),
        httpVersion: request.httpVersion,
        apiKeyId: (request as IncomingMessage & { apiKeyId?: string }).apiKeyId,
      },
      port,
      new Uint8Array(head),
      userId ?? "",
    ]);
  } catch {
    releaseSocket();
    socket.destroy();
  }
}
