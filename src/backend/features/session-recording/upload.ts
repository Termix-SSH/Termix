import type { WebSocket } from "ws";
import type { PluginWebSocketConnection } from "../../plugins/sdk/backend.js";
import { REQUIRED_CODE } from "./policy.js";
import {
  recordingMessage,
  recordTerminal,
  type TerminalRecorder,
} from "./terminal.js";

const MAX_MESSAGE_CHARS = 256 * 1024;
/** A serial port at its fastest is far below this. */
const CHARS_PER_SECOND = 1024 * 1024;
const BURST_CHARS = 8 * 1024 * 1024;
const MAX_PER_USER = 16;

const clampSize = (value: unknown, fallback: number) =>
  Number.isInteger(value)
    ? Math.min(Math.max(value as number, 1), 1000)
    : fallback;

/**
 * Records what a page shows of a session that never reaches the server,
 * which today is a serial port opened by the browser. The server puts the
 * times on it.
 *
 * Client sends: {type:"start",target,cols,rows} first, then
 * {type:"output",data}, {type:"input",data}, {type:"resize",cols,rows},
 * {type:"record",on}, {type:"end"}
 * Server sends: {type:"recording",active,required,cutShort?},
 * {type:"error",code,message}
 */
export function createUploads() {
  const open = new Map<string, number>();
  const sockets = new Set<WebSocket>();

  function handleConnection(connection: PluginWebSocketConnection): void {
    const ws = connection.socket as WebSocket;
    const { userId } = connection;
    if (!userId) return ws.close(1008, "Authentication required");
    if ((open.get(userId) ?? 0) >= MAX_PER_USER) {
      return ws.close(1013, "Too many recordings");
    }
    open.set(userId, (open.get(userId) ?? 0) + 1);
    sockets.add(ws);

    let recorder: TerminalRecorder | null = null;
    let finished = false;
    let allowance = BURST_CHARS;
    let checkedAt = Date.now();
    const send = (message: object) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
    };

    const start = (message: Record<string, unknown>) => {
      if (recorder) return;
      const target =
        typeof message.target === "string" ? message.target.trim() : "";
      const session = recordTerminal({
        hostId: null,
        target: target.slice(0, 200) || "Serial",
        userId,
        protocol: "serial",
        cols: clampSize(message.cols, 80),
        rows: clampSize(message.rows, 24),
        onState: (state) => send(recordingMessage(state)),
        onRefused: (text) => {
          send({ type: "error", code: REQUIRED_CODE, message: text });
          ws.close(1008, "Recording required");
        },
      });
      recorder = session;
      // onState only speaks up when a recording starts or ends.
      void session.decided.then(() => {
        if (!session.state.recording) {
          send(recordingMessage(session.state));
        }
      });
    };

    ws.on("message", (raw) => {
      const text = String(raw);
      const now = Date.now();
      allowance = Math.min(
        BURST_CHARS,
        allowance + ((now - checkedAt) / 1000) * CHARS_PER_SECOND,
      );
      checkedAt = now;
      allowance -= text.length;
      if (text.length > MAX_MESSAGE_CHARS || allowance < 0) {
        return ws.close(1009, "Too much data");
      }
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return;
      }
      if (!message || typeof message !== "object") return;
      if (message.type === "start") return start(message);
      if (!recorder) return;
      if (message.type === "output" && typeof message.data === "string") {
        recorder.output(message.data);
      } else if (message.type === "input" && typeof message.data === "string") {
        recorder.input(message.data);
      } else if (message.type === "resize") {
        recorder.resize(
          clampSize(message.cols, 80),
          clampSize(message.rows, 24),
        );
      } else if (message.type === "record") {
        void recorder.setOn(message.on === true);
      } else if (message.type === "end") {
        finished = true;
        ws.close(1000);
      }
    });

    ws.on("error", () => ws.close());
    ws.on("close", () => {
      sockets.delete(ws);
      const left = (open.get(userId) ?? 1) - 1;
      if (left > 0) open.set(userId, left);
      else open.delete(userId);
      // Without an end the page is gone, and with it the rest.
      void recorder?.end(
        finished ? { terminatedByOwner: true } : { cutShort: "lost" },
      );
    });
  }

  return {
    handleConnection,
    closeAll: () => sockets.forEach((ws) => ws.close(1001, "Stopped")),
  };
}
