import { pluginWsUrl } from "@/lib/plugin-transport";
import {
  readRecording,
  recordingRefusal,
} from "@/features/session-recording/live";
import type { TerminalLink } from "@/types/ssh-terminal/terminal-link";
import { messageOf, PLUGIN_ID, type ConsoleKind } from "./api";

interface ConsoleMessage {
  type: string;
  data?: unknown;
  key?: unknown;
  code?: unknown;
}

/** A guest's shell or serial port, as a line the terminal runs over. */
export function createConsoleLink({
  hostId,
  vmid,
  kind,
  detail,
}: {
  hostId: number;
  vmid: number;
  kind: ConsoleKind;
  detail: string;
}): TerminalLink {
  return {
    detail,
    open(events, size) {
      let socket: WebSocket | null = null;
      let over = false;
      const finish = (key?: unknown, refused?: string | null) => {
        if (over) return;
        over = true;
        socket?.close();
        events.onClose(refused ?? messageOf(key, "errors.closed"));
      };
      const send = (message: Record<string, unknown>) => {
        if (socket?.readyState === WebSocket.OPEN)
          socket.send(JSON.stringify(message));
      };
      void pluginWsUrl(PLUGIN_ID, "/console").then(
        (target) => {
          if (over) return;
          if (!target) return finish(`features.${PLUGIN_ID}.errors.console`);
          socket = new WebSocket(target.url, target.protocols);
          socket.onopen = () =>
            send({ type: "connect", data: { hostId, vmid, kind, ...size } });
          socket.onmessage = (event) => {
            const message = JSON.parse(String(event.data)) as ConsoleMessage;
            if (message.type === "connected") events.onOpen();
            else if (message.type === "output")
              events.onData(String(message.data ?? ""));
            else if (message.type === "recording")
              events.onRecording(readRecording(message));
            else if (message.type === "error")
              finish(message.key, recordingRefusal(message));
            else if (message.type === "disconnected") finish();
          };
          socket.onclose = () => finish();
        },
        () => finish(`features.${PLUGIN_ID}.errors.console`),
      );
      return {
        write: (data) => send({ type: "input", data }),
        resize: (cols, rows) => {
          size = { cols, rows };
          send({ type: "resize", data: size });
        },
        setRecording: (on) => send({ type: "set_recording", on }),
        close: () => {
          over = true;
          socket?.close();
        },
      };
    },
  };
}
