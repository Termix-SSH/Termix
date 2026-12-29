import type { Socket } from "node:net";
import type net from "node:net";
import type { WebSocket } from "ws";
import {
  failure,
  localAddress,
  normalizeAddresses,
  normalizeError,
  remoteAddress,
  tunnelName as nameOf,
  type C2STunnel,
  type C2SFailure,
} from "./addresses.js";
import {
  checkConnection,
  sendRemoteMessage,
  writeRemoteChunk,
  type LocalTarget,
} from "./streams.js";
import { assertSocketsSupported } from "./socket-path.js";
import { isSocketPath, socketOf } from "../../../../types/tunnels/sockets.js";

/** What a remote tunnel needs from the runtime that owns it. */
export interface RemoteContext {
  runtimes: Map<string, Runtime>;
  netImpl: Pick<typeof net, "createConnection">;
  log: (message: string, data?: unknown) => void;
  emit: () => void;
  setStatus: (name: string, status: TunnelStatus) => void;
  setError: (name: string, message: string) => void;
  openSocket: (name: string) => Promise<{ ws: WebSocket; url: string }>;
}

/** Listens on the SSH host and sends each connection back to this computer. */
export async function startRemote(
  ctx: RemoteContext,
  tunnel: C2STunnel,
  index = 0,
): Promise<StartResult> {
  const { runtimes, netImpl, log, emit, setStatus, setError, openSocket } = ctx;
  const name = nameOf(tunnel, index);
  const tunnelConfig = normalizeAddresses(tunnel);
  const localHost = localAddress(tunnelConfig);
  const remoteHost = remoteAddress(tunnelConfig);
  const localSocket = socketOf(tunnel.targetSocket);
  const hostSocket = socketOf(tunnel.listenSocket);
  const localPort = Number(tunnel.endpointPort);
  const remotePort = hostSocket ? 0 : Number(tunnel.sourcePort);

  if (!tunnel.sourceHostId) {
    return { success: false, error: "Endpoint SSH host is required" };
  }
  if (
    !hostSocket &&
    (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535)
  ) {
    return { success: false, error: "Invalid remote port" };
  }
  if (localSocket) {
    try {
      assertSocketsSupported();
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
    if (!isSocketPath(localSocket)) {
      return { success: false, error: "Invalid local socket path" };
    }
  } else if (
    !Number.isInteger(localPort) ||
    localPort < 1 ||
    localPort > 65535
  ) {
    return { success: false, error: "Invalid local port" };
  }

  const target: LocalTarget = localSocket
    ? { path: localSocket }
    : { host: localHost, port: localPort };
  const targetName = localSocket ?? `${localHost}:${localPort}`;
  const localTarget = await checkConnection(target);
  if (!localTarget.success) {
    return {
      success: false,
      error: `Local target ${targetName} is not reachable: ${localTarget.error}`,
    };
  }

  if (runtimes.get(name)) return { success: true, tunnelName: name };

  for (const runtime of runtimes.values()) {
    if (
      runtime.mode === "remote" &&
      runtime.sourceHostId === Number(tunnel.sourceHostId) &&
      runtime.remoteAddress === (hostSocket ?? remoteHost) &&
      runtime.sourcePort === remotePort
    ) {
      return {
        success: false,
        error: `Another client remote tunnel already uses ${hostSocket ?? `${remoteHost}:${remotePort}`} on this endpoint`,
      };
    }
  }

  const { ws, url } = await openSocket(tunnel.name || nameOf(tunnel));
  const sockets = new Map<string, Socket>();
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    for (const socket of sockets.values()) socket.destroy();
    sockets.clear();
    try {
      ws.close();
    } catch {
      // expected during shutdown
    }
  };

  runtimes.set(name, {
    ws,
    sockets,
    mode: "remote",
    sourceHostId: Number(tunnel.sourceHostId),
    sourcePort: remotePort,
    bindHost: localHost,
    targetPort: localSocket ? undefined : localPort,
    remoteAddress: hostSocket ?? remoteHost,
    status: { connected: false, status: "CONNECTING" },
    close: cleanup,
  });
  emit();

  return new Promise((resolve) => {
    let settled = false;
    const settle = (result: StartResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const drop = () => {
      cleanup();
      runtimes.delete(name);
      emit();
    };

    ws.on("open", () => {
      log(`[c2s] opening remote tunnel ${name}`, {
        url,
        remoteHost,
        remotePort,
        localTarget: targetName,
      });
      ws.send(
        JSON.stringify({
          type: "open",
          tunnelConfig: { ...tunnelConfig, name, mode: "remote" },
        }),
      );
    });

    ws.on("message", (data, isBinary) => {
      if (isBinary) return;

      let message: {
        type?: string;
        error?: string;
        streamId?: string;
        data?: string;
      };
      try {
        message = JSON.parse(data.toString());
      } catch (error) {
        const text = normalizeError(
          (error as Error).message,
          "Invalid relay message",
        );
        setError(name, text);
        cleanup();
        settle(failure(text, "Invalid relay message"));
        return;
      }

      if (message.type === "ready") {
        setStatus(name, { connected: true, status: "CONNECTED" });
        settle({ success: true, tunnelName: name });
        return;
      }

      if (message.type === "error") {
        const text = normalizeError(
          message.error,
          "Relay rejected the client tunnel",
        );
        setError(name, text);
        cleanup();
        runtimes.delete(name);
        emit();
        settle(failure(text, "Relay rejected the client tunnel"));
        return;
      }

      if (message.type === "connection" && message.streamId) {
        const streamId = message.streamId;
        const socket = netImpl.createConnection(target, () => {
          log(`[c2s] remote stream ${streamId} connected`, {
            name,
            target: targetName,
          });
        });
        sockets.set(streamId, socket);
        socket.on("data", (chunk) => {
          sendRemoteMessage(
            ws,
            { type: "data", streamId, data: chunk.toString("base64") },
            socket,
          );
        });
        socket.on("close", () => {
          sockets.delete(streamId);
          sendRemoteMessage(ws, { type: "close", streamId });
        });
        socket.on("error", (error) => {
          log(`[c2s] remote stream ${streamId} failed:`, {
            name,
            error: error.message,
          });
          sockets.delete(streamId);
          sendRemoteMessage(ws, {
            type: "close",
            streamId,
            error: error.message,
          });
        });
        return;
      }

      if (message.type === "data" && message.streamId && message.data) {
        const streamId = message.streamId;
        const socket = sockets.get(streamId);
        writeRemoteChunk(
          socket,
          Buffer.from(message.data, "base64"),
          ws,
          () => {
            if (socket) {
              sockets.delete(streamId);
              socket.destroy();
            }
          },
        );
        return;
      }

      if (message.type === "close" && message.streamId) {
        const socket = sockets.get(message.streamId);
        if (socket) {
          sockets.delete(message.streamId);
          socket.destroy();
        }
      }
    });

    ws.on("close", () => {
      drop();
      settle({ success: false, error: "Remote tunnel relay closed" });
    });

    ws.on("error", (error) => {
      const text = normalizeError(error.message, "Relay connection failed");
      setError(name, text);
      drop();
      settle(failure(text, "Relay connection failed"));
    });
  });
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
export type StartResult =
  | { success: true; tunnelName: string }
  | C2SFailure
  | { success: false; error: string };
export interface TunnelStatus {
  connected: boolean;
  status: string;
  reason?: string;
}
