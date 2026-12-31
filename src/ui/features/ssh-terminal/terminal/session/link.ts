import { onTyped } from "@/features/ssh-terminal/terminal/session/typed-input";
import type {
  TerminalLink,
  TerminalLinkConnection,
  TerminalLinkEvents,
} from "@/types/ssh-terminal/terminal-link";
import type { SessionBase } from "./session-base";
import { handleSocketMessage } from "./socket-messages";

const NO_ACKS = { drawn: () => {}, dispose: () => {} };

/**
 * Connects the terminal to a link. The session talks to a socket everywhere,
 * so the link stands in for one that knows input and size; the rest of the SSH
 * protocol has no meaning on a plain line.
 */
export function connectLink(
  s: SessionBase,
  link: TerminalLink,
  size: { cols: number; rows: number },
): void {
  s.inputDisposable?.dispose();
  s.inputDisposable = null;
  s.ws?.close();
  s.attemptId++;
  s.connecting = true;
  s.wasConnected = false;
  s.reconnectAttempts = 0;
  s.connectMessages = [];
  s.setError(null);
  s.set({ isConnecting: true, recording: null });
  s.output.reset();
  s.output.localEcho = null;

  let line: TerminalLinkConnection | null = null;
  let state: number = WebSocket.CONNECTING;
  const socket = {
    get readyState() {
      return state;
    },
    send(raw: string) {
      const message = JSON.parse(raw) as {
        type: string;
        data?: unknown;
      };
      if (message.type === "input" && typeof message.data === "string") {
        line?.write(message.data);
      } else if (message.type === "resize") {
        const { cols, rows } = message.data as { cols: number; rows: number };
        line?.resize?.(cols, rows);
      } else if (message.type === "set_recording") {
        line?.setRecording?.((message.data as { on: boolean }).on);
      }
    },
    close() {
      if (state === WebSocket.CLOSED) return;
      state = WebSocket.CLOSED;
      line?.close();
    },
  } as unknown as WebSocket;
  s.ws = socket;
  const current = () => !s.disposed && s.ws === socket;

  const onClose = (message: string) => {
    if (state === WebSocket.CLOSED) return;
    state = WebSocket.CLOSED;
    if (!current()) return;
    s.inputDisposable?.dispose();
    s.inputDisposable = null;
    s.connecting = false;
    // Only the user knows when the device is back.
    s.shouldNotReconnect = true;
    s.emitSessionMessage({ type: "session_closed" });
    const lost = s.wasConnected;
    s.wasConnected = false;
    s.log({ type: "error", stage: "connection", message });
    if (!lost) s.setError(message);
    s.set({
      isConnected: false,
      isConnecting: false,
      showDisconnected: lost,
    });
  };

  const events: TerminalLinkEvents = {
    onOpen() {
      if (state !== WebSocket.CONNECTING || !current()) return;
      state = WebSocket.OPEN;
      s.inputDisposable =
        s.term?.onData((data) => onTyped(s, socket, data)) ?? null;
      handleSocketMessage(s, { type: "connected" }, socket, NO_ACKS);
    },
    onData(data) {
      if (state !== WebSocket.OPEN || !current()) return;
      handleSocketMessage(s, { type: "data", data }, socket, NO_ACKS);
    },
    onRecording(recording) {
      if (current()) s.set({ recording });
    },
    onClose,
  };
  line = link.open(events, size);
}
