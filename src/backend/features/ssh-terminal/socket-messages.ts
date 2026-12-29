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
import {
  onAttachSession,
  onListSessions,
  onDisconnect,
} from "./socket-session.js";
import {
  onTotpResponse,
  onPasswordResponse,
  onReconnectWithCredentials,
  onHostKeyResponse,
  onFillPassword,
  onConnectToHost,
  handleSignInMessage,
} from "./socket-auth.js";
import type { ResizeData, TerminalConnection } from "./terminal-connection.js";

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

  // Flow control only touches this socket's own counters.
  if (c.handleFlowMessage(c.ws, type, data)) return;

  try {
    switch (type) {
      case "connectToHost":
        noteAgentPrompts(c.ws, data);
        onConnectToHost(c, data);
        break;

      case "attachSession":
        noteAgentPrompts(c.ws, data);
        onAttachSession(c, data);
        break;

      case "listSessions":
        onListSessions(c);
        break;

      case "resize": {
        const resizeData = data as ResizeData;
        handleResize(c, resizeData);
        break;
      }

      case "disconnect":
        onDisconnect(c);
        break;

      case "get_cwd":
        onGetCwd(c, data);
        break;

      case "open_file_in_editor":
        onOpenFileInEditor(c, data);
        break;

      case "input":
        onInput(c, data);
        break;

      case "set_recording":
        if (c.currentSessionId) {
          await c.sessionManager.setRecording(
            c.currentSessionId,
            (data as { on?: unknown } | null)?.on === true,
          );
        }
        break;

      case "agent_sign_answer":
        c.sessionManager
          .getSession(c.currentSessionId)
          ?.agentPrompts?.answer(c.ws, data);
        break;

      case "ping":
        onPing(c, data);
        break;

      case "connection_details":
        onConnectionDetails(c, data);
        break;

      case "fill_password":
        onFillPassword(c, data);
        break;

      case "zinput":
        onZmodemInput(c, data);
        break;

      case "zend":
        if (c.currentSessionId) c.zmodemGates.get(c.currentSessionId)?.end();
        break;

      case "tmux_attach":
        await onTmuxAttach(c, data);
        break;

      case "tmux_detach":
        onTmuxDetach(c);
        break;

      case "tmux_scroll":
        onTmuxScroll(c, data);
        break;

      case "tmux_capture":
        onTmuxCapture(c, data);
        break;

      case "totp_response":
        onTotpResponse(c, data);
        break;

      case "password_response":
        onPasswordResponse(c, data);
        break;

      case "reconnect_with_credentials":
        onReconnectWithCredentials(c, data);
        break;

      // Answered by core's host key check, which listens on this socket.
      case "host_key_verification_response":
        onHostKeyResponse(c);
        break;

      default:
        if (await handleSignInMessage(c, type, data)) break;
        c.sshLogger.warn("Unknown message type received", {
          operation: "websocket_message_unknown_type",
          userId: c.userId,
          messageType: type,
        });
    }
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

/** Answers only the user whose connection it is, so a guest gets nothing. */
export function onConnectionDetails(
  c: TerminalConnection,
  data: unknown,
): void {
  const id = (data as { id?: unknown } | null)?.id;
  if (typeof id !== "number") return;
  const client =
    c.sessionManager.getSession(c.currentSessionId)?.sshConn ?? c.sshConn;
  c.ws.send(
    JSON.stringify({
      type: "connection_details",
      id,
      details: connectionDetailsFor(client, c.userId),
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
  const client =
    c.sessionManager.getSession(c.currentSessionId)?.sshConn ?? c.sshConn;
  void measureSshDelay(client).then((sshMs) => {
    c.measuringDelay = false;
    if (c.ws.readyState === WebSocket.OPEN)
      c.ws.send(JSON.stringify({ type: "pong", id, sshMs }));
  });
}
