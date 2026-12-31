/** The connections arriving at a client tunnel's listener on this computer. */

import type { Socket } from "node:net";
import { WebSocket } from "ws";
import {
  SESSION_EXPIRED_ERROR,
  normalizeAddresses,
  normalizeError,
  parseSocks5Target,
  remoteAddress,
  tunnelName as nameOf,
  type C2STunnel,
} from "./addresses.js";
import {
  finishSocket,
  pauseSourceForSocket,
  writeRemoteChunk,
} from "./streams.js";

interface ConnectionDeps {
  openSocket: (name: string) => Promise<{ ws: WebSocket; url: string }>;
  log: (message: string, data?: unknown) => void;
  setError: (name: string, message: string) => void;
}

const SOCKS_OK = Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]);
const socksFailure = (code: number) =>
  Buffer.from([0x05, code, 0x00, 0x01, 0, 0, 0, 0, 0, 0]);

export function createConnections({
  openSocket,
  log,
  setError,
}: ConnectionDeps) {
  /** Carries one local connection over a relay socket of its own. */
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
    // A server that can pass on "done sending" says so when it is ready.
    let halfClose = false;
    let localDone = false;

    const cleanup = (finish: (socket: Socket) => void = destroy) => {
      if (closed) return;
      closed = true;
      try {
        finish(socket);
      } catch {
        // expected during shutdown
      }
      try {
        ws.close();
      } catch {
        // expected during shutdown
      }
    };
    const destroy = (target: Socket) => target.destroy();

    ws.on("error", (error) => {
      log(`[c2s] ${name} relay error:`, error.message);
      cleanup();
    });
    // The other end is done, so hand over what it sent before closing.
    ws.on("close", () => cleanup(finishSocket));
    // The program went away while the relay was being set up.
    if (socket.destroyed) return cleanup();

    const sendDone = () => ws.send(JSON.stringify({ type: "end" }));
    socket.on("data", (chunk: Buffer) => {
      if (ready && ws.readyState === WebSocket.OPEN) {
        ws.send(chunk);
        pauseSourceForSocket(ws, socket);
      } else {
        pendingChunks.push(chunk);
      }
    });
    socket.on("end", () => {
      localDone = true;
      if (!ready) return;
      if (halfClose) sendDone();
      else cleanup(finishSocket);
    });
    socket.resume();
    socket.on("close", () => cleanup());
    // One connection failing must not stop the tunnel: the listener refuses
    // new connections while the tunnel is not connected, and a browser opens
    // many at once.
    socket.on("error", (error) => {
      log(`[c2s] ${name} local socket error:`, error.message);
      cleanup();
    });

    ws.on("open", () => {
      ws.send(
        JSON.stringify({ type: "open", tunnelConfig, targetHost, targetPort }),
      );
    });

    const onReady = (canHalfClose: boolean) => {
      ready = true;
      halfClose = canHalfClose;
      if (initialData?.length) ws.send(initialData);
      while (pendingChunks.length > 0) ws.send(pendingChunks.shift()!);
      if (!localDone) return;
      if (halfClose) sendDone();
      else cleanup(finishSocket);
    };

    ws.on("message", (data, isBinary) => {
      if (isBinary) {
        writeRemoteChunk(
          socket,
          Buffer.isBuffer(data) ? data : Buffer.from(data as never),
          ws,
          cleanup,
        );
        return;
      }

      try {
        const message = JSON.parse(data.toString());
        if (message.type === "ready") {
          onReady(message.halfClose === true);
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

  /** Reads which address a SOCKS client wants, then relays to it. */
  function handleDynamic(tunnel: C2STunnel, socket: Socket): void {
    const name = tunnel.name || nameOf(tunnel);
    let buffer: Buffer = Buffer.alloc(0);
    let greeted = false;
    // Gone before it said where to: nothing is left to answer.
    const gone = () => socket.destroy();

    const fail = (code: number, message: string) => {
      setError(name, message);
      if (!socket.destroyed) {
        socket.write(socksFailure(code));
        socket.destroy();
      }
    };

    /** True once the greeting was answered and dropped from the buffer. */
    const readGreeting = (): boolean => {
      if (buffer.length < 2) return false;
      if (buffer[0] !== 0x05) {
        fail(0x01, "Invalid SOCKS5 greeting");
        return false;
      }
      const length = 2 + buffer[1];
      if (buffer.length < length) return false;
      socket.write(Buffer.from([0x05, 0x00]));
      buffer = buffer.subarray(length);
      return true;
    };

    const relay = (target: {
      host: string;
      port: number;
      bytesRead: number;
    }) => {
      socket.off("data", onData);
      socket.off("end", gone);
      const remainder = buffer.subarray(target.bytesRead);
      socket.write(SOCKS_OK);
      openRelay(tunnel, target.host, target.port, socket, remainder).catch(
        (error: Error) => {
          const message = normalizeError(error.message, "Dynamic relay failed");
          log("[c2s] dynamic relay failed:", message);
          fail(0x05, message);
        },
      );
    };

    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      try {
        greeted ||= readGreeting();
        if (!greeted || socket.destroyed) return;
        const target = parseSocks5Target(buffer);
        if (target) relay(target);
      } catch (error) {
        log("[c2s] SOCKS5 parse failed:", (error as Error).message);
        fail(0x01, (error as Error).message || "SOCKS5 parse failed");
      }
    };

    socket.on("data", onData);
    socket.on("end", gone);
  }

  function handleLocal(tunnel: C2STunnel, socket: Socket): void {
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

  return { openRelay, handleDynamic, handleLocal };
}
