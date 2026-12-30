import { WebSocket, type RawData } from "ws";
import { getErrorMessage } from "../../utils/error-message.js";
import { parseWsMessage } from "../shared/socket-messages.js";
import { noteAgentPrompts } from "./session-agent-prompts.js";
import { measureSshDelay } from "./ssh-delay.js";
import { connectionDetailsFor } from "../../hosts/connect/connection-details.js";
import {
  onTmuxAttach,
  onTmuxDetach,
  onTmuxScroll,
  onTmuxCapture,
} from "./socket-tmux.js";
import {
  onInput,
  onZmodemInput,
  onGetCwd,
  onOpenFileInEditor,
  handleResize,
} from "./socket-io.js";
import { onAttachSession, onListSessions } from "./socket-session.js";
import { endConnection, sessionOf } from "./connection-state.js";
import {
  onTotpResponse,
  onPasswordResponse,
  onReconnectWithCredentials,
  onFillPassword,
  onConnectToHost,
  handleSignInMessage,
} from "./socket-auth.js";
import type { ResizeData, TerminalConnection } from "./terminal-connection.js";

type MessageHandler = (
  c: TerminalConnection,
  data: unknown,
) => void | Promise<void>;

const HANDLERS = new Map<string, MessageHandler>([
  // Flow control only touches this socket's own counters.
  ["flow_control", (c) => c.sessionManager.enableFlowControl(c.ws)],
  [
    "ack",
    (c, data) => {
      if (typeof data === "number") c.sessionManager.ack(c.ws, data);
    },
  ],
  [
    "connectToHost",
    (c, data) => {
      noteAgentPrompts(c.ws, data);
      onConnectToHost(c, data);
    },
  ],
  [
    "attachSession",
    (c, data) => {
      noteAgentPrompts(c.ws, data);
      onAttachSession(c, data);
    },
  ],
  ["listSessions", onListSessions],
  ["resize", (c, data) => handleResize(c, data as ResizeData)],
  ["disconnect", endConnection],
  ["get_cwd", onGetCwd],
  ["open_file_in_editor", onOpenFileInEditor],
  ["input", onInput],
  [
    "set_recording",
    async (c, data) => {
      if (!c.currentSessionId) return;
      await c.sessionManager.setRecording(
        c.currentSessionId,
        (data as { on?: unknown } | null)?.on === true,
      );
    },
  ],
  [
    "agent_sign_answer",
    (c, data) => sessionOf(c)?.agentPrompts?.answer(c.ws, data),
  ],
  ["ping", onPing],
  ["connection_details", onConnectionDetails],
  ["fill_password", onFillPassword],
  ["zinput", onZmodemInput],
  [
    "zend",
    (c) => {
      if (c.currentSessionId) c.zmodemGates.get(c.currentSessionId)?.end();
    },
  ],
  ["tmux_attach", onTmuxAttach],
  ["tmux_detach", onTmuxDetach],
  ["tmux_scroll", onTmuxScroll],
  ["tmux_capture", onTmuxCapture],
  ["totp_response", onTotpResponse],
  ["password_response", onPasswordResponse],
  ["reconnect_with_credentials", onReconnectWithCredentials],
  // Answered by core's host key check, which listens on this socket.
  ["host_key_verification_response", () => {}],
]);

export async function onSocketMessage(c: TerminalConnection, msg: RawData) {
  if (!c.connection.isDataUnlocked()) {
    c.ws.send(
      JSON.stringify({
        type: "error",
        message: "Data access expired - please re-authenticate",
        code: "DATA_EXPIRED",
      }),
    );
    c.ws.close(1008, "Data access expired");
    return;
  }

  let type: string;
  let data: unknown;
  try {
    ({ type, data } = parseWsMessage(msg));
  } catch (e) {
    c.sshLogger.warn("Rejected malformed WebSocket message", {
      operation: "websocket_message_invalid",
      userId: c.userId,
      error: getErrorMessage(e),
    });
    c.ws.send(JSON.stringify({ type: "error", message: "Invalid message" }));
    return;
  }

  try {
    const handler = HANDLERS.get(type);
    if (handler) {
      await handler(c, data);
      return;
    }
    if (await handleSignInMessage(c, type, data)) return;
    c.sshLogger.warn("Unknown message type received", {
      operation: "websocket_message_unknown_type",
      userId: c.userId,
      messageType: type,
    });
  } catch (error) {
    // A malformed payload must never escape into the process-level
    // unhandledRejection handler, which exits the server.
    c.sshLogger.error("Error handling WebSocket message", error, {
      operation: "websocket_message_handler_error",
      userId: c.userId,
      messageType: type,
    });
    if (c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(
        JSON.stringify({
          type: "error",
          message: "Failed to process message",
        }),
      );
    }
  }
}

/** The SSH connection behind the socket, also while it logs in. */
function clientOf(c: TerminalConnection) {
  return sessionOf(c)?.sshConn ?? c.attempt?.conn;
}

/** Answers only the user whose connection it is, so a guest gets nothing. */
export function onConnectionDetails(
  c: TerminalConnection,
  data: unknown,
): void {
  const id = (data as { id?: unknown } | null)?.id;
  if (typeof id !== "number") return;
  c.ws.send(
    JSON.stringify({
      type: "connection_details",
      id,
      details: connectionDetailsFor(clientOf(c), c.userId),
    }),
  );
}

/** A plain ping keeps the socket alive. One with an id also times the host. */
export function onPing(c: TerminalConnection, data: unknown): void {
  const id =
    data && typeof data === "object" && "id" in data
      ? (data as { id: unknown }).id
      : undefined;
  if (typeof id !== "number" || c.measuringDelay) {
    c.ws.send(JSON.stringify({ type: "pong" }));
    return;
  }
  c.measuringDelay = true;
  void measureSshDelay(clientOf(c)).then((sshMs) => {
    c.measuringDelay = false;
    if (c.ws.readyState === WebSocket.OPEN)
      c.ws.send(JSON.stringify({ type: "pong", id, sshMs }));
  });
}
