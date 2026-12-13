import { AsyncResource } from "async_hooks";
import { ZmodemGate } from "./zmodem.js";
import { WebSocket, type RawData } from "ws";

import { type PluginWebSocketConnection } from "../../plugins/sdk/backend.js";
import { getErrorMessage, parseWsMessage } from "./helpers.js";

import { stripTerminalQueries } from "./terminal-queries.js";

import { isMessageAllowedForParticipant } from "./session-manager.js";
import type { SessionGuestsV1, SharedSessionRef } from "./services.js";
import { randomUUID } from "node:crypto";
import type {
  ResizeData,
  TerminalConnection,
  TerminalSocketDeps,
} from "./terminal-connection.js";

export type { TerminalSocketDeps } from "./terminal-connection.js";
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
  onJoinSharedSession,
  onCollabSubscribe,
  onCollabUnsubscribe,
} from "./socket-session.js";
import {
  cleanupAuthState,
  onTotpResponse,
  onPasswordResponse,
  onReconnectWithCredentials,
  onHostKeyResponse,
  onFillPassword,
  onConnectToHost,
  handleSignInMessage,
} from "./socket-auth.js";

/**
 * Serves /plugin-ws/ssh-terminal/terminal.
 *
 * The route is public with optional auth: a signed-in user arrives with a
 * token core verifies, and a share-link or room guest arrives with a token of
 * its own that is resolved here. Socket and ssh2 listeners are bound with
 * AsyncResource so every ctx call inside them still runs as the socket's user.
 */
export function createTerminalSocket(deps: TerminalSocketDeps) {
  const { ctx, log: sshLogger, sessionManager } = deps;
  const authLogger = sshLogger;
  // Per session, so a reattached tab keeps the transfer state.
  const zmodemGates = new Map<string, ZmodemGate>();
  const bind = <A extends unknown[], R>(fn: (...args: A) => R) =>
    AsyncResource.bind(fn);

  /**
   * A tab that says "flow_control" acks what its terminal drew, and the
   * shell pauses while it is far behind (see applyBackpressure).
   */
  const handleFlowMessage = (
    ws: WebSocket,
    type: string,
    data: unknown,
  ): boolean => {
    if (type === "flow_control") {
      sessionManager.enableFlowControl(ws);
      return true;
    }
    if (type === "ack") {
      if (typeof data === "number") sessionManager.ack(ws, data);
      return true;
    }
    return false;
  };
  const sockets = new Set<WebSocket>();

  function closeAll(): void {
    for (const ws of sockets) {
      try {
        ws.close(1001, "Terminal plugin disabled");
      } catch {
        // Already gone.
      }
    }
    sockets.clear();
  }

  /** Joins an anonymous guest socket to a live shared session, read-only or not per the share. */
  async function attachShareGuest(
    ws: WebSocket,
    share: SharedSessionRef,
    guests: SessionGuestsV1,
  ): Promise<void> {
    const session = sessionManager.getSession(share.sessionId);
    if (!session || !session.isConnected) {
      ws.close(1008, "Session has ended");
      return;
    }

    const joined = sessionManager.joinAsParticipant(share.sessionId, ws, {
      userId: null,
      permissionLevel: share.permissionLevel,
      guestLabel: "Guest",
      shareId: share.id,
    });
    if (!joined) {
      ws.close(1008, "Session is no longer active");
      return;
    }

    guests.recordJoin(share.id).catch(() => {});

    const buffered = stripTerminalQueries(sessionManager.getBuffer(joined));
    if (buffered) {
      ws.send(JSON.stringify({ type: "data", data: buffered }));
    }
    ws.send(
      JSON.stringify({ type: "sessionAttached", sessionId: share.sessionId }),
    );
    ws.send(JSON.stringify({ type: "connected", message: "Joined session" }));

    const currentSessionId: string = share.sessionId;

    let wsAlive = true;
    ws.on("pong", () => {
      wsAlive = true;
    });
    const wsPingInterval = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        if (!wsAlive) {
          ws.terminate();
          return;
        }
        wsAlive = false;
        ws.ping();
      } else {
        clearInterval(wsPingInterval);
      }
    }, 30000);

    ws.on("close", () => {
      clearInterval(wsPingInterval);
      sessionManager.removeParticipant(currentSessionId, ws);
      sshLogger.info("Guest left shared terminal session", {
        operation: "terminal_guest_disconnect",
        sessionId: currentSessionId,
        shareId: share.id,
      });
    });

    ws.on("message", (msg: RawData) => {
      let type: string;
      let data: unknown;
      try {
        ({ type, data } = parseWsMessage(msg));
      } catch {
        return;
      }

      if (handleFlowMessage(ws, type, data)) return;

      const liveSession = sessionManager.getSession(currentSessionId);
      const participant = liveSession
        ? sessionManager.getParticipantForWs(liveSession, ws)
        : null;
      // A guest is only ever a participant. Once it has left (or was never
      // added) it may send nothing, or a read-only guest could "disconnect"
      // and then type into the owner's shell as nobody in particular.
      if (!participant || !isMessageAllowedForParticipant(participant, type)) {
        return;
      }

      switch (type) {
        case "input": {
          if (typeof data !== "string") break;
          const inputData = data;
          sessionManager.bufferInput(currentSessionId, inputData);
          const inputStream = liveSession?.sshStream;
          if (inputStream) {
            try {
              inputStream.write(Buffer.from(inputData, "utf8"));
            } catch {
              inputStream.write(Buffer.from(inputData, "latin1"));
            }
          }
          break;
        }
        case "ping":
          ws.send(JSON.stringify({ type: "pong" }));
          break;
        case "disconnect":
          sessionManager.removeParticipant(currentSessionId, ws);
          ws.close(1000, "Left the session");
          break;
        default:
          break;
      }
    });
  }

  /**
   * A share-link (?shareToken) or collab room (?roomGuestToken) guest. Never
   * touches user credentials: guests join an already-live stream. Session
   * sharing resolves the token; without it guest links are refused.
   */
  async function handleGuestConnection(
    ws: WebSocket,
    connection: PluginWebSocketConnection,
    tokens: { shareToken?: string; roomGuestToken?: string },
  ): Promise<void> {
    const guests = await deps.getGuests();
    if (!guests) {
      ws.close(1008, "Session sharing is not available");
      return;
    }
    const resolved = await guests.resolve({
      ...tokens,
      clientIp: connection.clientIp,
    });
    if ("reason" in resolved) {
      ws.close(1008, resolved.reason);
      return;
    }
    return attachShareGuest(ws, resolved.share, guests);
  }

  const shared = {
    deps,
    ctx,
    sshLogger,
    authLogger,
    sessionManager,
    zmodemGates,
    bind,
    handleFlowMessage,
  };

  async function handleConnection(
    connection: PluginWebSocketConnection,
  ): Promise<void> {
    const c = {} as TerminalConnection;
    c.deps = shared.deps;
    c.ctx = shared.ctx;
    c.sshLogger = shared.sshLogger;
    c.authLogger = shared.authLogger;
    c.sessionManager = shared.sessionManager;
    c.zmodemGates = shared.zmodemGates;
    c.bind = shared.bind;
    c.handleFlowMessage = shared.handleFlowMessage;
    c.connection = connection;
    c.ws = c.connection.socket as WebSocket;
    c.req = c.connection.request as import("http").IncomingMessage;
    c.sessionId = undefined;
    sockets.add(c.ws);
    c.ws.once("close", () => sockets.delete(c.ws));

    c.ws.on("error", (error) => {
      c.sshLogger.error("WebSocket connection error", error, {
        operation: "ws_error",
        sessionId: c.sessionId,
      });
    });

    c.urlObj = new URL(c.req.url || "", "http://localhost");
    c.shareToken = c.urlObj.searchParams.get("shareToken");

    if (c.shareToken) {
      await handleGuestConnection(c.ws, c.connection, {
        shareToken: c.shareToken,
      });
      return;
    }
    c.roomGuestToken = c.urlObj.searchParams.get("roomGuestToken");
    if (c.roomGuestToken) {
      await handleGuestConnection(c.ws, c.connection, {
        roomGuestToken: c.roomGuestToken,
      });
      return;
    }

    if (!c.connection.userId) {
      c.ws.close(1008, "Authentication required");
      return;
    }
    c.userId = c.connection.userId;
    c.asSessionOwner = async (run: () => Promise<void>) => {
      let entered = false;
      try {
        await c.ctx.asUser(c.userId, () => {
          entered = true;
          return run();
        });
      } catch (error) {
        // Older cores require the impersonation grant even for the same user.
        if (
          entered ||
          !error ||
          typeof error !== "object" ||
          !("code" in error) ||
          error.code !== "EPLUGINCAP" ||
          (await c.ctx.currentActor()) !== c.userId
        ) {
          throw error;
        }
        await run();
      }
    };

    if (!c.connection.isDataUnlocked()) {
      c.ws.send(
        JSON.stringify({
          type: "error",
          message: "Data locked - re-authenticate with password",
          code: "DATA_LOCKED",
        }),
      );
      c.ws.close(1008, "Data access required");
      return;
    }

    c.sshLogger.info("Terminal WebSocket connection established", {
      operation: "terminal_ws_connect",
      sessionId: c.sessionId,
      userId: c.userId,
    });

    c.currentSessionId = null;
    // Set once this socket joins someone else's session. It never becomes the
    // owner of anything after that, even with no participant row.
    c.isJoiner = false;
    c.sshConn = null;
    c.sshStream = null;
    c.lastJumpClient = null;
    c.keyboardInteractiveFinish = null;
    c.totpPromptSent = false;
    c.totpTimeout = null;
    c.isKeyboardInteractive = false;
    c.isConnecting = false;
    c.isConnected = false;
    c.isCleaningUp = false;
    c.isShellInitializing = false;
    c.isDuplicateConnDiscarded = false;
    // The keyboard-interactive handler whose browser sign-in is pending.
    c.browserSignInId = null;
    c.browserSignInTimeout = null;
    c.isAwaitingAuthCredentials = false;
    c.lastConnectOptions = {};

    c.wsAlive = true;

    c.ws.on("pong", () => {
      c.wsAlive = true;
    });

    // Attached from somewhere else: this socket no longer drives that session.
    c.sessionManager.onTakenOver(c.ws, () => {
      c.currentSessionId = null;
      c.sshStream = null;
      c.sshConn = null;
      c.isConnected = false;
    });

    c.wsPingInterval = setInterval(() => {
      if (c.ws.readyState === WebSocket.OPEN) {
        if (!c.wsAlive) {
          c.sshLogger.warn(
            "WebSocket pong timeout - terminating zombie connection",
            {
              operation: "ws_pong_timeout",
              userId: c.userId,
              sessionId: c.currentSessionId,
            },
          );
          c.ws.terminate();
          return;
        }
        c.wsAlive = false;
        c.ws.ping();
      }
    }, 30000);

    // What session sharing's room hub gets: the socket itself can't cross
    // to its process, so a stable key and a send function do.
    c.roomSocket = {
      termixSocketKey: randomUUID(),
      send: (payload: string) => {
        if (c.ws.readyState === WebSocket.OPEN) c.ws.send(payload);
      },
    };

    c.ws.on(
      "close",
      c.bind(() => {
        clearInterval(c.wsPingInterval);
        void c.deps
          .getSharing()
          .then((sharing) => sharing?.unsubscribeRoom(c.roomSocket))
          .catch(() => {});
        c.sshLogger.info("Terminal WebSocket disconnected", {
          operation: "terminal_ws_disconnect",
          sessionId: c.sessionId,
          userId: c.userId,
        });

        if (c.currentSessionId) {
          const session = c.sessionManager.getSession(c.currentSessionId);
          if (session?.isConnected) {
            const participant = c.sessionManager.getParticipantForWs(
              session,
              c.ws,
            );
            if (participant && !participant.isOwner) {
              c.sessionManager.removeParticipant(c.currentSessionId, c.ws);
            } else {
              // Only detach if this WS is still the owner's attached socket, or
              // no owner is currently attached. If a refresh reconnected and
              // reattached a new WS before this close event fired, we must not
              // clobber that new attachment.
              const ownerStillAttached = Array.from(
                session.participants.values(),
              ).some((p) => p.isOwner && p.ws !== c.ws);
              if (!ownerStillAttached) {
                c.sessionManager.detachWs(c.currentSessionId);
              }
            }
          } else {
            c.sessionManager.destroySession(c.currentSessionId);
            c.currentSessionId = null;
          }
        }
        cleanupAuthState(c);
      }),
    );

    c.ws.on(
      "message",
      c.bind(async (msg: RawData) => {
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
          c.ws.send(
            JSON.stringify({ type: "error", message: "Invalid message" }),
          );
          return;
        }

        // Flow control only touches this socket's own counters.
        if (c.handleFlowMessage(c.ws, type, data)) return;

        // Server-side gate: non-owner participants (read-only or read-write
        // guests/joiners) may only send input/ping/disconnect - everything else
        // (auth flows, tmux, resize, etc.) is owner-only and silently ignored.
        if (type !== "joinSharedSession") {
          const gateSession = c.currentSessionId
            ? c.sessionManager.getSession(c.currentSessionId)
            : null;
          const gateParticipant = gateSession
            ? c.sessionManager.getParticipantForWs(gateSession, c.ws)
            : null;
          if (c.isJoiner && !gateParticipant) return;
          if (!isMessageAllowedForParticipant(gateParticipant, type)) {
            return;
          }
        }

        try {
          switch (type) {
            case "connectToHost":
              onConnectToHost(c, data);
              break;

            case "attachSession":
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

            case "ping":
              c.ws.send(JSON.stringify({ type: "pong" }));
              break;

            case "fill_password":
              onFillPassword(c, data);
              break;

            case "zinput":
              onZmodemInput(c, data);
              break;

            case "zend":
              if (c.currentSessionId)
                c.zmodemGates.get(c.currentSessionId)?.end();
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

            case "collab_subscribe":
              await onCollabSubscribe(c, data);
              break;

            case "collab_unsubscribe":
              onCollabUnsubscribe(c, data);
              break;

            case "joinSharedSession":
              await onJoinSharedSession(c, data);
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
      }),
    );

    // Note: PTY-level keepalive (writing \x00 to the stream) was removed.
    // It was causing ^@ characters to appear in terminals with echoctl enabled.
    // SSH-level keepalive is configured via connectConfig (keepaliveInterval,
    // keepaliveCountMax, tcpKeepAlive), which handles connection health monitoring
    // without producing visible output on the terminal.
  }

  return { handleConnection, closeAll };
}
