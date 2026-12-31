import type { Socket } from "node:net";
import net from "node:net";
import { WebSocket } from "ws";

const WS_HIGH_WATERMARK = 1024 * 1024;
const WS_LOW_WATERMARK = 256 * 1024;
const STREAM_WRITE_LIMIT = 8 * 1024 * 1024;

export type LocalTarget = { host: string; port: number } | { path: string };

export function checkConnection(
  target: LocalTarget,
): Promise<{ success: boolean; error?: string }> {
  return new Promise((resolve) => {
    const socket = net.createConnection(target);
    const timer = setTimeout(() => {
      socket.destroy();
      resolve({ success: false, error: "Connection timed out" });
    }, 5000);

    socket.once("connect", () => {
      clearTimeout(timer);
      socket.destroy();
      resolve({ success: true });
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      socket.destroy();
      resolve({ success: false, error: error.message });
    });
  });
}

export function pauseSourceForSocket(ws: WebSocket, source?: Socket): void {
  if (!source?.pause || !source?.resume) return;
  if (!(ws.bufferedAmount > WS_HIGH_WATERMARK)) return;

  source.pause();
  const resumeTimer = setInterval(() => {
    if (
      ws.readyState !== WebSocket.OPEN ||
      source.destroyed ||
      ws.bufferedAmount <= WS_LOW_WATERMARK
    ) {
      clearInterval(resumeTimer);
      if (ws.readyState === WebSocket.OPEN && !source.destroyed) {
        source.resume();
      }
    }
  }, 25);
}

export function sendRemoteMessage(
  ws: WebSocket,
  message: Record<string, unknown>,
  source?: Socket,
): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message), (error) => {
      if (error && source?.destroy) source.destroy(error);
    });
    pauseSourceForSocket(ws, source);
  }
}

export function writeRemoteChunk(
  target: Socket | undefined,
  chunk: Buffer,
  ws: WebSocket,
  closeTarget: () => void,
): void {
  if (!target || target.destroyed) return;

  if (target.writableLength > STREAM_WRITE_LIMIT) {
    closeTarget();
    return;
  }

  const canContinue = target.write(chunk);
  if (!canContinue && !ws.isPaused && typeof ws.pause === "function") {
    ws.pause();
    // A socket that closes never drains, and the relay must not stay paused.
    const resume = () => {
      target.off("drain", resume);
      target.off("close", resume);
      if (ws.readyState === WebSocket.OPEN && typeof ws.resume === "function") {
        ws.resume();
      }
    };
    target.once("drain", resume);
    target.once("close", resume);
  }
}

/** Closes a socket once what was written to it has gone out. */
export function finishSocket(socket: Socket): void {
  if (typeof socket.end !== "function") {
    socket.destroy();
    return;
  }
  socket.end(() => socket.destroy());
}
