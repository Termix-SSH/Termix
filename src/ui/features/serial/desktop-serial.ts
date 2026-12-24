import { pluginWsUrl } from "@/lib/plugin-transport";
import { readRecording } from "@/features/session-recording/live";
import type { SerialErrorCode, SerialPortEntry } from "@/types/serial/settings";
import type { SerialDevice, SerialFailure } from "./device";

type ServerMessage =
  | { type: "ports"; data: SerialPortEntry[] }
  | { type: "connected" }
  | { type: "data"; data: string }
  | { type: "disconnected" }
  | { type: "recording" }
  | { type: "error"; code: SerialErrorCode | "RECORDING_REQUIRED" };

/** The desktop app's own backend, never a linked server. */
async function openSocket(): Promise<WebSocket | null> {
  const target = await pluginWsUrl("serial", "/console", { origin: "local" });
  return target ? new WebSocket(target.url, target.protocols) : null;
}

function onMessage(
  socket: WebSocket,
  handle: (message: ServerMessage) => void,
): void {
  socket.addEventListener("message", (event) => {
    handle(JSON.parse(String(event.data)) as ServerMessage);
  });
}

/** The ports of this computer. Rejects with a failure code. */
export async function listDesktopPorts(): Promise<SerialPortEntry[]> {
  const socket = await openSocket().catch(() => null);
  if (!socket) throw "noBackend" satisfies SerialFailure;
  try {
    return await new Promise<SerialPortEntry[]>((resolve, reject) => {
      socket.addEventListener("open", () =>
        socket.send(JSON.stringify({ type: "list" })),
      );
      socket.addEventListener("close", () => reject("noBackend"));
      onMessage(socket, (message) => {
        if (message.type === "ports") resolve(message.data);
        else if (message.type === "error") reject(message.code);
      });
    });
  } finally {
    socket.close();
  }
}

function toText(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}

/** A port of the computer the desktop app runs on. */
export function desktopSerialDevice(path: string): SerialDevice {
  return {
    name: path,
    open(line, events, size) {
      let socket: WebSocket | null = null;
      let connected = false;
      let asked = size;
      let closed = false;
      const end = (reason: SerialFailure) => {
        if (closed) return;
        closed = true;
        socket?.close();
        events.onClose(reason);
      };
      const send = (message: object) => {
        if (connected && socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify(message));
        }
      };

      openSocket().then(
        (opened) => {
          if (!opened) return end("noBackend");
          if (closed) return opened.close();
          socket = opened;
          opened.addEventListener("open", () => {
            asked = size;
            opened.send(
              JSON.stringify({
                type: "connect",
                data: { path, ...line, ...size },
              }),
            );
          });
          opened.addEventListener("close", () => end("noBackend"));
          onMessage(opened, (message) => {
            if (closed) return;
            if (message.type === "connected") {
              connected = true;
              // Bigger or smaller since it was asked for.
              if (size !== asked) send({ type: "resize", data: size });
              events.onOpen();
            } else if (message.type === "data") {
              events.onData(
                Uint8Array.from(message.data, (char) => char.charCodeAt(0)),
              );
            } else if (message.type === "disconnected") {
              end("unplugged");
            } else if (message.type === "recording") {
              events.onRecording(readRecording(message));
            } else if (message.type === "error") {
              if (message.code === "RECORDING_REQUIRED")
                end("recordingRequired");
              else if (connected) events.onWarning(message.code);
              else end(message.code);
            }
          });
        },
        () => end("noBackend"),
      );

      return {
        write: (bytes) => send({ type: "input", data: toText(bytes) }),
        sendBreak: () => send({ type: "break" }),
        resize(cols, rows) {
          size = { cols, rows };
          send({ type: "resize", data: size });
        },
        setRecording: (on) => send({ type: "set_recording", on }),
        close() {
          if (closed) return;
          closed = true;
          socket?.close();
        },
      };
    },
  };
}
