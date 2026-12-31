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
  finishSocket,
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
  /** A tunnel that worked has dropped. */
  lost?: (reason: string) => void;
}

interface RemoteEnds {
  localHost: string;
  remoteHost: string;
  /** The socket or port on this computer. */
  localSocket?: string;
  localPort: number;
  /** The socket or port on the SSH host. */
  hostSocket?: string;
  remotePort: number;
}

/** Why the local end can not be used, or null. */
function localEndProblem({
  localSocket,
  localPort,
}: RemoteEnds): string | null {
  if (!localSocket) return isPort(localPort) ? null : "Invalid local port";
  try {
    assertSocketsSupported();
  } catch (error) {
    return (error as Error).message;
  }
  return isSocketPath(localSocket) ? null : "Invalid local socket path";
}

const isPort = (port: number) =>
  Number.isInteger(port) && port >= 1 && port <= 65535;

function problemWith(tunnel: C2STunnel, ends: RemoteEnds): string | null {
  if (!tunnel.sourceHostId) return "Endpoint SSH host is required";
  if (!ends.hostSocket && !isPort(ends.remotePort)) {
    return "Invalid remote port";
  }
  return localEndProblem(ends);
}

/** Whether another tunnel already listens on the same place on that host. */
function takenBy(
  runtimes: Map<string, Runtime>,
  tunnel: C2STunnel,
  { hostSocket, remoteHost, remotePort }: RemoteEnds,
): string | null {
  const where = hostSocket ?? remoteHost;
  const taken = [...runtimes.entries()].some(
    ([name, runtime]) =>
      name !== tunnel.name &&
      runtime.mode === "remote" &&
      runtime.sourceHostId === Number(tunnel.sourceHostId) &&
      runtime.remoteAddress === where &&
      runtime.sourcePort === remotePort,
  );
  return taken
    ? `Another client remote tunnel already uses ${hostSocket ?? `${remoteHost}:${remotePort}`} on this endpoint`
    : null;
}

interface RelayMessage {
  type?: string;
  error?: string;
  streamId?: string;
  data?: string;
}

/** The connections arriving on the SSH host, each dialed on this computer. */
function createStreams(
  ctx: RemoteContext,
  ws: WebSocket,
  name: string,
  target: LocalTarget,
) {
  const { netImpl, log } = ctx;
  const targetName =
    "path" in target ? target.path : `${target.host}:${target.port}`;
  const sockets = new Map<string, Socket>();

  function open(streamId: string): void {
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
  }

  function take(message: RelayMessage): void {
    const { type, streamId, data } = message;
    if (!streamId) return;
    if (type === "connection") return open(streamId);
    const socket = sockets.get(streamId);
    if (type === "end") {
      socket?.end();
    } else if (type === "data" && data) {
      writeRemoteChunk(socket, Buffer.from(data, "base64"), ws, () => {
        if (socket) {
          sockets.delete(streamId);
          socket.destroy();
        }
      });
    } else if (type === "close" && socket) {
      sockets.delete(streamId);
      finishSocket(socket);
    }
  }

  return { sockets, take };
}

function remoteEnds(tunnel: C2STunnel): RemoteEnds {
  const normalized = normalizeAddresses(tunnel);
  const hostSocket = socketOf(tunnel.listenSocket);
  return {
    localHost: localAddress(normalized),
    remoteHost: remoteAddress(normalized),
    localSocket: socketOf(tunnel.targetSocket),
    localPort: Number(tunnel.endpointPort),
    hostSocket,
    remotePort: hostSocket ? 0 : Number(tunnel.sourcePort),
  };
}

/** Listens on the SSH host and sends each connection back to this computer. */
export async function startRemote(
  ctx: RemoteContext,
  tunnel: C2STunnel,
  index = 0,
): Promise<StartResult> {
  const { runtimes } = ctx;
  const name = nameOf(tunnel, index);
  const ends = remoteEnds(tunnel);
  const problem = problemWith(tunnel, ends);
  if (problem) return { success: false, error: problem };

  const target: LocalTarget = ends.localSocket
    ? { path: ends.localSocket }
    : { host: ends.localHost, port: ends.localPort };
  // A tunnel waiting to reconnect keeps its row until this one takes it.
  const waiting = runtimes.get(name)?.waiting ? runtimes.get(name) : undefined;
  const localTarget = await checkConnection(target);
  if (!localTarget.success) {
    return {
      success: false,
      error: `Local target ${ends.localSocket ?? `${ends.localHost}:${ends.localPort}`} is not reachable: ${localTarget.error}`,
    };
  }
  if (waiting && runtimes.get(name) !== waiting) {
    return { success: false, error: "Tunnel stopped" };
  }

  if (!waiting && runtimes.get(name)) {
    return { success: true, tunnelName: name };
  }
  const taken = takenBy(runtimes, { ...tunnel, name }, ends);
  if (taken) return { success: false, error: taken };

  return openRemoteRelay(ctx, tunnel, name, target, ends);
}

/** Asks the linked server to listen, and carries what arrives there. */
async function openRemoteRelay(
  ctx: RemoteContext,
  tunnel: C2STunnel,
  name: string,
  target: LocalTarget,
  ends: RemoteEnds,
): Promise<StartResult> {
  const { runtimes, log, emit, setStatus, setError, openSocket } = ctx;
  const tunnelConfig = normalizeAddresses(tunnel);
  const { ws, url } = await openSocket(tunnel.name || name);
  const streams = createStreams(ctx, ws, name, target);
  let closed = false;
  let ready = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    for (const socket of streams.sockets.values()) socket.destroy();
    streams.sockets.clear();
    try {
      ws.close();
    } catch {
      // expected during shutdown
    }
  };

  const runtime: Runtime = {
    ws,
    sockets: streams.sockets,
    mode: "remote",
    sourceHostId: Number(tunnel.sourceHostId),
    sourcePort: ends.remotePort,
    bindHost: ends.localHost,
    targetPort: ends.localSocket ? undefined : ends.localPort,
    remoteAddress: ends.hostSocket ?? ends.remoteHost,
    status: { connected: false, status: "CONNECTING" },
    close: cleanup,
  };
  runtimes.set(name, runtime);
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
      // A tunnel started again since has its own row.
      if (runtimes.get(name) !== runtime) return;
      runtimes.delete(name);
      emit();
    };
    // A drop after it worked is tried again, one before is only reported.
    const lose = (reason: string) => {
      if (ready && !closed && runtimes.get(name) === runtime && ctx.lost) {
        cleanup();
        ctx.lost(reason);
      } else {
        drop();
      }
    };
    const fail = (error: unknown, fallback: string) => {
      const text = normalizeError(error, fallback);
      if (ready) return lose(text);
      setError(name, text);
      drop();
      settle(failure(text, fallback));
    };

    ws.on("open", () => {
      log(`[c2s] opening remote tunnel ${name}`, {
        url,
        remoteHost: ends.remoteHost,
        remotePort: ends.remotePort,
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

      let message: RelayMessage;
      try {
        message = JSON.parse(data.toString());
      } catch (error) {
        fail((error as Error).message, "Invalid relay message");
        return;
      }

      if (message.type === "ready") {
        ready = true;
        setStatus(name, { connected: true, status: "CONNECTED" });
        settle({ success: true, tunnelName: name });
      } else if (message.type === "error") {
        fail(message.error, "Relay rejected the client tunnel");
      } else {
        streams.take(message);
      }
    });

    ws.on("close", () => {
      lose("Remote tunnel relay closed");
      settle({ success: false, error: "Remote tunnel relay closed" });
    });

    ws.on("error", (error) => fail(error.message, "Relay connection failed"));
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
  /** Dropped, and waiting to try again. */
  waiting?: boolean;
  /** Set when the user stops it, so closing its relay is not a drop. */
  stopped?: boolean;
  /** A local or dynamic tunnel's relay dropped after it worked. */
  lost?: (reason: string) => void;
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
