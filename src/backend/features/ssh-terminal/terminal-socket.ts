import { isAskUsername, isValidLoginName } from "../shared/ask-username.js";
import { AsyncResource } from "async_hooks";
import { StringDecoder } from "string_decoder";
import { decodeZmodemInput, ZmodemGate } from "./zmodem.js";
import { WebSocket, type RawData } from "ws";
import ssh2Pkg, {
  type Client as SSHClientType,
  type ClientChannel,
  type PseudoTtyOptions,
} from "ssh2";
import {
  PluginSshInteractionError,
  type PluginSshHost,
  type PluginWebSocketConnection,
} from "../../plugins/sdk/backend.js";
import {
  asObject,
  asString,
  getErrorMessage,
  hostAddressMismatch,
  HOST_ADDRESS_MISMATCH_MESSAGE,
  HOST_NOT_ON_THIS_SERVER_MESSAGE,
  HOST_LOGIN_REQUIRED_MESSAGE,
  isRetriableDnsError,
  cdCommandFor,
  MemoryAgent,
  parseWsMessage,
  resolveHostForSshConnect,
  resolveServerHostId,
  resolveServerJumpHosts,
  toTerminalDimension,
  authFollowUp,
} from "./helpers.js";
import {
  isAtPasswordPrompt,
  stripAnsi,
} from "../../../types/ssh-terminal/password-prompt.js";
import { SSHAuthManager } from "./keyboard-prompt.js";
import { ADMIN_KEYS, HOST_KEYS } from "./settings.js";
import { bridgeX11, parseDisplay } from "../shared/x11.js";
import {
  findTmuxSession,
  planTmuxAttach,
  readTmuxSessionRef,
  type TmuxSessionRef,
} from "./tmux-attach-plan.js";
import { stripTerminalQueries } from "./terminal-queries.js";
import { tmuxScrollCommand } from "./tmux-scroll.js";
import {
  TMUX_CAPTURE_MAX_BYTES,
  tidyCapture,
  tmuxCaptureScript,
} from "./tmux-capture.js";
import { SHELL_CWD_COMMAND } from "./shell-cwd.js";
import {
  createCloudflareTunnelStream,
  normalizeCloudflareEndpoint,
  resolveTunnelSettings,
} from "./cloudflare-tunnel.js";
import { isMessageAllowedForParticipant } from "./session-manager.js";
import type {
  SessionGuestsV1,
  SharedSessionRef,
  TmuxSessionsV1,
} from "./services.js";
import { tmuxHandle } from "./tmux-handle.js";
import { randomUUID } from "node:crypto";
import type {
  ConnectAttempt,
  ConnectToHostData,
  ResizeData,
  TerminalConnection,
  TerminalSocketDeps,
  TOTPResponseData,
} from "./terminal-connection.js";

export type { TerminalSocketDeps } from "./terminal-connection.js";
import { escapeSingleQuoted } from "../../../types/shell-quote.js";

const { Client, utils: ssh2Utils } = ssh2Pkg;

/**
 * tmux's creation time for a session just made, so the tab can find it again
 * after a rename. Undefined when it cannot be read.
 */
async function tmuxCreatedAt(
  tmux: TmuxSessionsV1,
  client: unknown,
  name: string,
): Promise<number | undefined> {
  try {
    const { sessions } = await tmux.detect(client);
    return sessions.find((s) => s.name === name)?.created;
  } catch {
    return undefined;
  }
}

/**
 * The tmux session a server session shows. Sent when a tab reattaches to it,
 * so a restored tab knows which tmux session to attach again if it ever has to
 * log in anew.
 */
function tmuxSessionOf(session: {
  tmuxSessionName: string | null;
  tmuxSessionCreated?: number | null;
}): TmuxSessionRef | null {
  if (!session.tmuxSessionName) return null;
  return {
    name: session.tmuxSessionName,
    created: session.tmuxSessionCreated ?? undefined,
  };
}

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
        cleanupAuthState();
      }),
    );

    function resetConnectionState() {
      c.isConnecting = false;
      c.isConnected = false;
      c.isKeyboardInteractive = false;
      c.keyboardInteractiveFinish = null;
      c.totpPromptSent = false;
      c.browserSignInId = null;
    }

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
            case "connectToHost": {
              const connectData = data as ConnectToHostData;
              if (!connectData?.hostConfig) {
                c.ws.send(
                  JSON.stringify({
                    type: "error",
                    message: "Missing host configuration",
                  }),
                );
                break;
              }
              connectData.hostConfig.userId = c.userId;
              c.lastConnectOptions = {
                initialPath: connectData.initialPath,
                executeCommand: connectData.executeCommand,
                tmuxAttachSession: connectData.tmuxAttachSession,
                tmuxReattach: connectData.tmuxReattach,
              };
              handleConnectToHost(connectData).catch((error) => {
                const errMsg = getErrorMessage(error);
                if (
                  errMsg.includes("Cannot parse privateKey") &&
                  errMsg.includes("no passphrase")
                ) {
                  c.isAwaitingAuthCredentials = true;
                  c.ws.send(
                    JSON.stringify({
                      type: "passphrase_required",
                      message:
                        "The SSH key is encrypted. Please enter the passphrase to unlock it.",
                    }),
                  );
                  return;
                }
                c.sshLogger.error("Failed to connect to host", error, {
                  operation: "ssh_connect",
                  userId: c.userId,
                  hostId: connectData.hostConfig?.id,
                  ip: connectData.hostConfig?.ip,
                });
                c.ws.send(
                  JSON.stringify({
                    type: "error",
                    message: "Failed to connect to host: " + errMsg,
                  }),
                );
              });
              break;
            }

            case "attachSession": {
              const attachData = data as {
                sessionId: string;
                cols: number;
                rows: number;
                tabInstanceId?: string;
                zmodem?: boolean;
              };
              c.sshLogger.info("Attempting to attach session", {
                operation: "terminal_attach_session",
                sessionId: attachData.sessionId,
                tabInstanceId: attachData.tabInstanceId,
                userId: c.userId,
                requestedCols: attachData.cols,
                requestedRows: attachData.rows,
              });
              const session = c.sessionManager.attachWs(
                attachData.sessionId,
                c.userId,
                c.ws,
                attachData.tabInstanceId,
              );
              if (session) {
                c.sshLogger.success("Session attached successfully", {
                  operation: "terminal_attach_success",
                  sessionId: attachData.sessionId,
                  sessionCreatedAt: session.createdAt,
                  wasDetached: !!session.lastDetachedAt,
                  detachedDuration: session.lastDetachedAt
                    ? Date.now() - session.lastDetachedAt
                    : 0,
                });
                c.currentSessionId = attachData.sessionId;
                c.zmodemGates
                  .get(attachData.sessionId)
                  ?.enable(attachData.zmodem === true);
                c.sshStream = session.sshStream;
                c.sshConn = session.sshConn;
                c.isConnecting = false;
                c.isConnected = true;
                const buffered = stripTerminalQueries(
                  c.sessionManager.getBuffer(session),
                );
                if (buffered) {
                  c.ws.send(JSON.stringify({ type: "data", data: buffered }));
                }
                const attachCols = toTerminalDimension(attachData.cols);
                const attachRows = toTerminalDimension(attachData.rows);
                if (
                  attachCols &&
                  attachRows &&
                  (attachCols !== session.cols || attachRows !== session.rows)
                ) {
                  session.sshStream?.setWindow(
                    attachRows,
                    attachCols,
                    attachRows,
                    attachCols,
                  );
                  c.sessionManager.resizeSession(
                    session.id,
                    attachCols,
                    attachRows,
                  );
                }

                c.ws.send(
                  JSON.stringify({
                    type: "sessionAttached",
                    sessionId: attachData.sessionId,
                    tmuxSession: tmuxSessionOf(session),
                  }),
                );
                c.ws.send(
                  JSON.stringify({
                    type: "connected",
                    message: "Session reattached",
                  }),
                );
              } else {
                c.sshLogger.warn(
                  "Session attachment failed - will create new connection",
                  {
                    operation: "terminal_attach_failed",
                    sessionId: attachData.sessionId,
                    tabInstanceId: attachData.tabInstanceId,
                    userId: c.userId,
                    reason: "session_not_found_or_invalid",
                  },
                );
                c.ws.send(
                  JSON.stringify({
                    type: "sessionExpired",
                    sessionId: attachData.sessionId,
                  }),
                );
              }
              break;
            }

            case "listSessions": {
              const sessions = c.sessionManager.getUserSessions(c.userId);
              c.ws.send(
                JSON.stringify({
                  type: "sessionList",
                  sessions: sessions.map((s) => ({
                    id: s.id,
                    hostId: s.hostId,
                    hostName: s.hostName,
                    createdAt: s.createdAt,
                    lastDetachedAt: s.lastDetachedAt,
                    tmuxSessionName: s.tmuxSessionName,
                  })),
                }),
              );
              break;
            }

            case "resize": {
              const resizeData = data as ResizeData;
              handleResize(resizeData);
              break;
            }

            case "disconnect": {
              const disconnectSession = c.currentSessionId
                ? c.sessionManager.getSession(c.currentSessionId)
                : null;
              const disconnectParticipant = disconnectSession
                ? c.sessionManager.getParticipantForWs(disconnectSession, c.ws)
                : null;
              if (
                c.isJoiner ||
                (disconnectParticipant && !disconnectParticipant.isOwner)
              ) {
                if (c.currentSessionId) {
                  c.sessionManager.removeParticipant(c.currentSessionId, c.ws);
                  c.currentSessionId = null;
                }
                // Drop the owner's channel too, or the old references would
                // still reach their shell.
                c.sshStream = null;
                c.sshConn = null;
                c.isConnected = false;
                break;
              }
              if (c.currentSessionId) {
                c.sessionManager.destroySession(c.currentSessionId);
                c.currentSessionId = null;
              }
              cleanupAuthState();
              c.sshConn = null;
              c.sshStream = null;
              break;
            }

            case "get_cwd": {
              const activeConn =
                c.sessionManager.getSession(c.currentSessionId)?.sshConn ??
                c.sshConn;
              if (!activeConn) {
                c.ws.send(JSON.stringify({ type: "cwd", path: "/" }));
                break;
              }
              activeConn.exec(SHELL_CWD_COMMAND, (err, execStream) => {
                if (err) {
                  c.ws.send(JSON.stringify({ type: "cwd", path: "/" }));
                  return;
                }
                let stdout = "";
                execStream.on("data", (chunk: Buffer) => {
                  stdout += chunk.toString("utf-8");
                });
                execStream.stderr.on("data", () => {});
                execStream.on("close", () => {
                  const cwd = stdout.trim() || "/";
                  if (c.ws.readyState === WebSocket.OPEN) {
                    c.ws.send(JSON.stringify({ type: "cwd", path: cwd }));
                  }
                });
              });
              break;
            }

            case "open_file_in_editor": {
              const requestedPath = asString(asObject(data).path);
              const activeConn =
                c.sessionManager.getSession(c.currentSessionId)?.sshConn ??
                c.sshConn;
              if (!activeConn || !requestedPath) {
                c.ws.send(
                  JSON.stringify({
                    type: "open_file_in_editor",
                    path: requestedPath || "/",
                  }),
                );
                break;
              }
              const escapedPath = escapeSingleQuoted(requestedPath);
              activeConn.exec(
                `realpath '${escapedPath}' 2>/dev/null || echo '${escapedPath}'`,
                (err, execStream) => {
                  if (err) {
                    c.ws.send(
                      JSON.stringify({
                        type: "open_file_in_editor",
                        path: requestedPath,
                      }),
                    );
                    return;
                  }
                  let stdout = "";
                  execStream.on("data", (chunk: Buffer) => {
                    stdout += chunk.toString("utf-8");
                  });
                  execStream.stderr.on("data", () => {});
                  execStream.on("close", () => {
                    const resolvedPath = stdout.trim() || requestedPath;
                    if (c.ws.readyState === WebSocket.OPEN) {
                      c.ws.send(
                        JSON.stringify({
                          type: "open_file_in_editor",
                          path: resolvedPath,
                        }),
                      );
                    }
                  });
                },
              );
              break;
            }

            case "input": {
              if (typeof data !== "string") break;
              const inputData = data;
              if (c.currentSessionId) {
                c.sessionManager.bufferInput(c.currentSessionId, inputData);
              }
              const inputStream =
                c.sessionManager.getSession(c.currentSessionId)?.sshStream ??
                c.sshStream;
              if (inputStream) {
                if (inputData === "\t") {
                  inputStream.write(inputData);
                } else if (
                  typeof inputData === "string" &&
                  inputData.startsWith("\x1b")
                ) {
                  inputStream.write(inputData);
                } else {
                  try {
                    inputStream.write(Buffer.from(inputData, "utf8"));
                  } catch (error) {
                    c.sshLogger.error(
                      "Error writing input to SSH stream",
                      error,
                      {
                        operation: "ssh_input_encoding",
                        userId: c.userId,
                        dataLength: inputData.length,
                      },
                    );
                    inputStream.write(Buffer.from(inputData, "latin1"));
                  }
                }
              }
              break;
            }

            case "ping":
              c.ws.send(JSON.stringify({ type: "pong" }));
              break;

            case "fill_password": {
              const kind =
                (data as { kind?: unknown } | null)?.kind === "sudo"
                  ? "sudo"
                  : "login";
              void fillSavedPassword(kind).then((ok) =>
                c.ws.send(JSON.stringify({ type: "fill_password_result", ok })),
              );
              break;
            }

            case "zinput": {
              const bytes = decodeZmodemInput(data);
              const zStream =
                c.sessionManager.getSession(c.currentSessionId)?.sshStream ??
                c.sshStream;
              if (bytes && zStream) zStream.write(bytes);
              break;
            }

            case "zend":
              if (c.currentSessionId)
                c.zmodemGates.get(c.currentSessionId)?.end();
              break;

            case "tmux_attach": {
              const tmuxData = data as {
                sessionName: string;
                created?: unknown;
              };
              const session = c.currentSessionId
                ? c.sessionManager.getSession(c.currentSessionId)
                : null;
              const tmux = session?.sshStream ? await c.deps.getTmux() : null;
              if (session?.sshStream && tmux) {
                const shell = tmuxHandle(session.sshConn, session.sshStream);
                const existingName = tmuxData.sessionName || undefined;
                if (existingName) {
                  void tmux
                    .attachOrCreate(
                      shell,
                      existingName,
                      undefined,
                      session.hostId,
                    )
                    .catch(() => {});
                  session.tmuxSessionName = existingName;
                  session.tmuxSessionCreated =
                    readTmuxSessionRef({
                      name: existingName,
                      created: tmuxData.created,
                    })?.created ?? null;
                  c.sshLogger.info("User selected tmux session to attach", {
                    operation: "tmux_user_attach",
                    sessionName: existingName,
                    hostId: session.hostId,
                  });
                  c.ws.send(
                    JSON.stringify({
                      type: "tmux_session_attached",
                      sessionName: existingName,
                      created: session.tmuxSessionCreated ?? undefined,
                    }),
                  );
                } else {
                  const newName = `termix-${session.hostId}-${Date.now().toString(36).slice(-4)}`;
                  void tmux
                    .attachOrCreate(shell, undefined, newName, session.hostId)
                    .catch(() => {});
                  const sshConn = session.sshConn;
                  if (sshConn) {
                    (async () => {
                      const confirmed = await tmux.waitForSession(
                        tmuxHandle(sshConn),
                        newName,
                      );
                      session.tmuxSessionName = confirmed;
                      session.tmuxSessionCreated =
                        (await tmuxCreatedAt(
                          tmux,
                          tmuxHandle(sshConn),
                          confirmed,
                        )) ?? null;
                      c.sshLogger.info("User requested new tmux session", {
                        operation: "tmux_user_create",
                        sessionName: confirmed,
                        hostId: session.hostId,
                      });
                      c.ws.send(
                        JSON.stringify({
                          type: "tmux_session_created",
                          sessionName: confirmed,
                          created: session.tmuxSessionCreated ?? undefined,
                        }),
                      );
                    })();
                  }
                }
              }
              break;
            }

            case "tmux_detach": {
              const session = c.currentSessionId
                ? c.sessionManager.getSession(c.currentSessionId)
                : null;
              if (session?.sshConn && session.tmuxSessionName) {
                const tmuxName = session.tmuxSessionName;
                session.sshStream?.write("\x02d");
                session.tmuxSessionName = null;
                session.tmuxSessionCreated = null;
                c.sshLogger.info("User detached from tmux session", {
                  operation: "tmux_user_detach",
                  sessionName: tmuxName,
                  hostId: session.hostId,
                });
                c.ws.send(
                  JSON.stringify({
                    type: "tmux_detached",
                    sessionName: tmuxName,
                  }),
                );
              }
              break;
            }

            case "tmux_scroll": {
              const scroll = asObject(data);
              const session = c.currentSessionId
                ? c.sessionManager.getSession(c.currentSessionId)
                : null;
              const name =
                asString(scroll.sessionName) || session?.tmuxSessionName;
              const direction = scroll.direction === "down" ? "down" : "up";
              const conn = session?.sshConn ?? c.sshConn;
              if (!conn || !name || name === "(active)") break;
              conn.exec(
                tmuxScrollCommand(name, direction, Number(scroll.lines)),
                (err, execStream) => {
                  if (err) return;
                  execStream.on("data", () => {});
                  execStream.stderr.on("data", () => {});
                },
              );
              break;
            }

            case "tmux_capture": {
              const request = asObject(data);
              const requestId = Number(request.requestId) || 0;
              const session = c.currentSessionId
                ? c.sessionManager.getSession(c.currentSessionId)
                : null;
              const conn = session?.sshConn ?? c.sshConn;
              const reply = (text: string | null) => {
                if (c.ws.readyState === c.ws.OPEN)
                  c.ws.send(
                    JSON.stringify({ type: "tmux_capture", requestId, text }),
                  );
              };
              if (!conn) {
                reply(null);
                break;
              }
              conn.exec("sh -s", (err, execStream) => {
                if (err) return reply(null);
                const chunks: Buffer[] = [];
                let size = 0;
                execStream.on("data", (chunk: Buffer) => {
                  if (size >= TMUX_CAPTURE_MAX_BYTES) return;
                  chunks.push(chunk);
                  size += chunk.length;
                });
                execStream.stderr.on("data", () => {});
                execStream.on("close", () => {
                  const text = tidyCapture(
                    Buffer.concat(chunks)
                      .subarray(0, TMUX_CAPTURE_MAX_BYTES)
                      .toString("utf8"),
                  );
                  reply(text || null);
                });
                execStream.end(
                  tmuxCaptureScript(
                    asString(request.sessionName) || session?.tmuxSessionName,
                  ),
                );
              });
              break;
            }

            case "totp_response": {
              const totpData = data as TOTPResponseData;
              if (c.keyboardInteractiveFinish && totpData?.code) {
                if (c.totpTimeout) {
                  clearTimeout(c.totpTimeout);
                  c.totpTimeout = null;
                }
                const totpCode = totpData.code;
                c.keyboardInteractiveFinish([totpCode]);
                c.keyboardInteractiveFinish = null;
                c.totpPromptSent = false;
              } else {
                c.sshLogger.warn(
                  "TOTP response received but no callback available",
                  {
                    operation: "totp_response_error",
                    userId: c.userId,
                    hasCallback: !!c.keyboardInteractiveFinish,
                    hasCode: !!totpData?.code,
                  },
                );
                c.ws.send(
                  JSON.stringify({
                    type: "error",
                    message:
                      "TOTP authentication state lost. Please reconnect.",
                  }),
                );
              }
              break;
            }

            case "password_response": {
              const passwordData = data as TOTPResponseData;
              // A push-confirm prompt is answered with an empty string.
              if (
                c.keyboardInteractiveFinish &&
                typeof passwordData?.code === "string"
              ) {
                if (c.totpTimeout) {
                  clearTimeout(c.totpTimeout);
                  c.totpTimeout = null;
                }
                const password = passwordData.code;
                c.keyboardInteractiveFinish([password]);
                c.keyboardInteractiveFinish = null;
              } else {
                c.sshLogger.warn(
                  "Password response received but no callback available",
                  {
                    operation: "password_response_error",
                    userId: c.userId,
                    hasCallback: !!c.keyboardInteractiveFinish,
                    hasCode: !!passwordData?.code,
                  },
                );
                c.ws.send(
                  JSON.stringify({
                    type: "error",
                    message:
                      "Password authentication state lost. Please reconnect.",
                  }),
                );
              }
              break;
            }

            case "reconnect_with_credentials": {
              const credentialsData = data as {
                cols: number;
                rows: number;
                hostConfig: ConnectToHostData["hostConfig"];
                password?: string;
                sshKey?: string;
                keyPassword?: string;
              };

              if (!credentialsData?.hostConfig) {
                c.ws.send(
                  JSON.stringify({
                    type: "error",
                    message: "Missing host configuration",
                  }),
                );
                break;
              }
              credentialsData.hostConfig.userId = c.userId;

              if (credentialsData.password) {
                credentialsData.hostConfig.password = credentialsData.password;
                credentialsData.hostConfig.authType = "password";
                (
                  credentialsData.hostConfig as Record<string, unknown>
                ).userProvidedPassword = true;
              } else if (credentialsData.sshKey) {
                credentialsData.hostConfig.key = credentialsData.sshKey;
                credentialsData.hostConfig.keyPassword =
                  credentialsData.keyPassword;
                credentialsData.hostConfig.authType = "key";
              } else if (credentialsData.keyPassword) {
                credentialsData.hostConfig.keyPassword =
                  credentialsData.keyPassword;
              }

              c.isAwaitingAuthCredentials = false;
              if (c.currentSessionId) {
                c.sessionManager.destroySession(c.currentSessionId);
                c.currentSessionId = null;
              }
              cleanupAuthState();
              c.sshConn = null;
              c.sshStream = null;

              const reconnectData: ConnectToHostData = {
                ...c.lastConnectOptions,
                cols: credentialsData.cols,
                rows: credentialsData.rows,
                hostConfig: credentialsData.hostConfig,
              };

              handleConnectToHost(reconnectData).catch((error) => {
                const errMsg = getErrorMessage(error);
                if (
                  errMsg.includes("Cannot parse privateKey") &&
                  errMsg.includes("no passphrase")
                ) {
                  c.isAwaitingAuthCredentials = true;
                  c.ws.send(
                    JSON.stringify({
                      type: "passphrase_required",
                      message:
                        "The SSH key is encrypted. Please enter the passphrase to unlock it.",
                    }),
                  );
                  return;
                }
                c.sshLogger.error(
                  "Failed to reconnect with credentials",
                  error,
                  {
                    operation: "ssh_reconnect_with_credentials",
                    userId: c.userId,
                    hostId: credentialsData.hostConfig?.id,
                    ip: credentialsData.hostConfig?.ip,
                  },
                );
                c.ws.send(
                  JSON.stringify({
                    type: "error",
                    message:
                      "Failed to connect with provided credentials: " + errMsg,
                  }),
                );
              });
              break;
            }

            case "collab_subscribe": {
              const { roomId } = (data ?? {}) as { roomId?: string };
              if (typeof roomId !== "string" || !roomId) break;
              try {
                const sharing = await c.deps.getSharing();
                const joined = sharing
                  ? await sharing.subscribeRoom(roomId, c.roomSocket)
                  : false;
                if (!joined) {
                  c.ws.send(
                    JSON.stringify({
                      type: "error",
                      message: "Room not found",
                    }),
                  );
                }
              } catch (error) {
                c.sshLogger.error("Failed to subscribe to collab room", error, {
                  operation: "collab_subscribe_error",
                  userId: c.userId,
                });
              }
              break;
            }

            case "collab_unsubscribe": {
              const { roomId } = (data ?? {}) as { roomId?: string };
              void c.deps
                .getSharing()
                .then((sharing) =>
                  sharing?.unsubscribeRoom(
                    c.roomSocket,
                    typeof roomId === "string" ? roomId : undefined,
                  ),
                )
                .catch(() => {});
              break;
            }

            case "joinSharedSession": {
              const joinData = data as {
                shareId: string;
                tabInstanceId?: string;
              };
              try {
                const sharing = await c.deps.getSharing();
                const authorized = sharing
                  ? await sharing.authorizeJoin(joinData.shareId)
                  : null;
                if (!sharing || !authorized) {
                  c.ws.send(
                    JSON.stringify({
                      type: "error",
                      message: "Share not found or not accessible",
                    }),
                  );
                  break;
                }
                const { share, displayName } = authorized;

                const joinedSession = c.sessionManager.joinAsParticipant(
                  share.sessionId,
                  c.ws,
                  {
                    userId: c.userId,
                    permissionLevel: share.permissionLevel,
                    displayName,
                    tabInstanceId: joinData.tabInstanceId,
                    shareId: share.id,
                  },
                );
                if (!joinedSession) {
                  c.ws.send(
                    JSON.stringify({
                      type: "error",
                      message: "Shared session is no longer active",
                    }),
                  );
                  break;
                }

                c.currentSessionId = share.sessionId;
                c.isJoiner = true;
                c.sshStream = joinedSession.sshStream;
                c.sshConn = joinedSession.sshConn;
                c.isConnecting = false;
                c.isConnected = true;

                sharing.recordJoin(share.id).catch(() => {});

                const buffered = stripTerminalQueries(
                  c.sessionManager.getBuffer(joinedSession),
                );
                if (buffered) {
                  c.ws.send(JSON.stringify({ type: "data", data: buffered }));
                }
                c.ws.send(
                  JSON.stringify({
                    type: "sessionAttached",
                    sessionId: share.sessionId,
                  }),
                );
                c.ws.send(
                  JSON.stringify({
                    type: "connected",
                    message: "Joined session",
                  }),
                );
              } catch (error) {
                c.sshLogger.error("Failed to join shared session", error, {
                  operation: "terminal_join_shared_session_error",
                  userId: c.userId,
                  shareId: joinData.shareId,
                });
                c.ws.send(
                  JSON.stringify({
                    type: "error",
                    message: "Failed to join shared session",
                  }),
                );
              }
              break;
            }

            // Answered by core's host key check, which listens on this socket.
            case "host_key_verification_response":
              break;

            default:
              if (await handleSignInMessage(type, data)) break;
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

    /**
     * Starts the browser sign-in behind an "<interaction>_auth_required"
     * message. The provider for the host's auth type wins; otherwise the first
     * provider that owns this interaction.
     */
    async function startAuthInteraction(
      interaction: string,
      hostId: number,
      payload: unknown,
    ): Promise<void> {
      await c.ctx.ssh.startInteraction(interaction, {
        hostId,
        socket: c.ws,
        requestOrigin: c.connection.requestOrigin,
        payload: (payload ?? {}) as Record<string, unknown>,
      });
    }

    /**
     * Messages a sign-in's UI sends: "<interaction>_start_auth", "_cancel"
     * and "_auth_completed" for a provider's browser step, and
     * "<handler>_auth_continue" for a pending keyboard-interactive browser
     * round. False for anything else.
     */
    async function handleSignInMessage(
      type: string,
      data: unknown,
    ): Promise<boolean> {
      const match =
        /^([a-z0-9-]+)_(start_auth|cancel|auth_completed|auth_continue)$/.exec(
          type,
        );
      if (!match) return false;
      const [, name, action] = match;
      const payload = (data ?? {}) as Record<string, unknown>;
      const hostId = Number(payload.hostId);

      if (action === "start_auth") {
        try {
          await startAuthInteraction(name, hostId, payload);
        } catch (error) {
          c.sshLogger.error("Failed to start sign-in", error, {
            operation: "sign_in_start_error",
            interaction: name,
            userId: c.userId,
            hostId,
          });
          c.ws.send(
            JSON.stringify({
              type: `${name}_error`,
              requestId: "",
              hostId,
              error:
                error instanceof PluginSshInteractionError
                  ? error.message
                  : getErrorMessage(error, "Failed to start authentication"),
            }),
          );
        }
        return true;
      }

      if (action === "cancel") {
        try {
          await c.ctx.ssh.cancelInteraction(name, {
            requestId:
              typeof payload.requestId === "string"
                ? payload.requestId
                : undefined,
            hostId: Number.isInteger(hostId) ? hostId : undefined,
          });
          resetConnectionState();
        } catch (error) {
          c.sshLogger.error("Failed to cancel sign-in", error, {
            operation: "sign_in_cancel_error",
            interaction: name,
            userId: c.userId,
          });
        }
        return true;
      }

      if (action === "auth_continue") {
        if (name === c.browserSignInId && c.keyboardInteractiveFinish) {
          if (c.browserSignInTimeout) {
            clearTimeout(c.browserSignInTimeout);
            c.browserSignInTimeout = null;
          }
          c.keyboardInteractiveFinish([""]);
          c.keyboardInteractiveFinish = null;
          c.browserSignInId = null;
        }
        return true;
      }

      const completed = payload as {
        hostId: number;
        cols?: number;
        rows?: number;
        hostConfig?: ConnectToHostData["hostConfig"];
      };
      resetConnectionState();
      const reconnectConfig: ConnectToHostData = {
        cols: completed.cols || 80,
        rows: completed.rows || 24,
        hostConfig:
          completed.hostConfig ||
          ({
            id: completed.hostId,
            ip: "",
            port: 22,
            username: "",
            userId: c.userId,
          } as ConnectToHostData["hostConfig"]),
      };
      handleConnectToHost(reconnectConfig).catch((error) => {
        c.sshLogger.error("Failed to reconnect after sign-in", error, {
          operation: "sign_in_reconnect_error",
          interaction: name,
          userId: c.userId,
          hostId: completed.hostId,
        });
        c.ws.send(
          JSON.stringify({
            type: "error",
            message:
              "Failed to connect after authentication: " +
              getErrorMessage(error),
          }),
        );
      });
      return true;
    }

    /**
     * Types the host's saved password at the prompt the terminal waits at.
     * The terminal view runs in a frame that never gets saved passwords, so
     * it asks for this instead. Only the session's owner can, and only while
     * the output ends in a password prompt.
     */
    async function fillSavedPassword(kind: "sudo" | "login"): Promise<boolean> {
      if (c.isJoiner || !c.currentSessionId) return false;
      const session = c.sessionManager.getSession(c.currentSessionId);
      if (!session || session.userId !== c.userId) return false;
      if (!isAtPasswordPrompt(stripAnsi(session.outputTail))) return false;
      const stream = session.sshStream ?? c.sshStream;
      if (!stream) return false;
      const host = (await c.ctx.ssh
        .resolveHost(session.hostId, {
          syncId: session.hostSyncId ?? null,
        } as { syncId?: string | null })
        .catch(() => null)) as {
        password?: unknown;
        sudoPassword?: unknown;
      } | null;
      const password =
        kind === "sudo"
          ? host?.sudoPassword || host?.password
          : host?.password || host?.sudoPassword;
      if (typeof password !== "string" || !password) return false;
      session.outputTail = "";
      stream.write(`${password}\n`);
      return true;
    }

    async function handleConnectToHost(data: ConnectToHostData) {
      const a = {} as ConnectAttempt;
      a.connectData = data;
      a.hostConfig = data.hostConfig;
      a.initialPath = data.initialPath;
      a.executeCommand = data.executeCommand;
      a.tmuxAttachSession = data.tmuxAttachSession;
      a.tmuxReattach = readTmuxSessionRef(data.tmuxReattach);
      a.id = a.hostConfig.id;
      a.hostSyncId = a.hostConfig.syncId;
      a.rawIp = a.hostConfig.ip;
      a.clientPort = a.hostConfig.port;
      a.clientUsername = a.hostConfig.username;
      a.password = a.hostConfig.password;
      a.key = a.hostConfig.key;
      a.keyPassword = a.hostConfig.keyPassword;
      a.keyType = a.hostConfig.keyType;
      a.authType = a.hostConfig.authType;
      a.credentialId = a.hostConfig.credentialId;
      a.clientIp = a.rawIp?.replace(/^\[|\]$/g, "").trim() || a.rawIp;
      a.ip = a.clientIp;
      a.port = a.clientPort;
      a.username = a.clientUsername;
      c.sshLogger.info("Resolving SSH host configuration", {
        operation: "terminal_host_resolve",
        sessionId: c.sessionId,
        userId: c.userId,
        hostId: a.id,
      });

      a.sendLog = (
        stage: string,
        level: string,
        message: string,
        details?: Record<string, unknown>,
      ) => {
        c.ws.send(
          JSON.stringify({
            type: "connection_log",
            data: { stage, level, message, details },
          }),
        );
      };

      if (
        !a.username ||
        typeof a.username !== "string" ||
        a.username.trim() === ""
      ) {
        c.sshLogger.error("Invalid username provided", undefined, {
          operation: "ssh_connect",
          hostId: a.id,
          ip: a.ip,
        });
        c.ws.send(
          JSON.stringify({
            type: "error",
            message: "Invalid username provided",
          }),
        );
        return;
      }

      if (!a.ip || typeof a.ip !== "string" || a.ip.trim() === "") {
        c.sshLogger.error("Invalid IP provided", undefined, {
          operation: "ssh_connect",
          hostId: a.id,
          username: a.username,
        });
        c.ws.send(
          JSON.stringify({ type: "error", message: "Invalid IP provided" }),
        );
        return;
      }

      if (!a.port || typeof a.port !== "number" || a.port <= 0) {
        c.sshLogger.error("Invalid port provided", undefined, {
          operation: "ssh_connect",
          hostId: a.id,
          ip: a.ip,
          username: a.username,
          port: a.port,
        });
        c.ws.send(
          JSON.stringify({ type: "error", message: "Invalid port provided" }),
        );
        return;
      }

      if (c.isConnecting || c.isConnected) {
        c.sshLogger.warn("Connection already in progress or established", {
          operation: "ssh_connect",
          hostId: a.id,
          isConnecting: c.isConnecting,
          isConnected: c.isConnected,
        });
        c.ws.send(
          JSON.stringify({
            type: "error",
            message: "Connection already in progress",
            code: "DUPLICATE_CONNECTION",
          }),
        );
        return;
      }

      c.isConnecting = true;
      c.sshConn = new Client();
      a.pendingConn = c.sshConn;

      a.sendLog("dns", "info", `Starting address resolution of ${a.ip}`);
      a.sendLog("tcp", "info", `Connecting to ${a.ip} port ${a.port}`);

      a.onConnectionTimeout = () => {
        if (c.sshConn && c.isConnecting && !c.isConnected) {
          c.sshLogger.error("SSH connection timeout", undefined, {
            operation: "ssh_connect",
            hostId: a.id,
            ip: a.ip,
            port: a.port,
            username: a.username,
          });
          c.ws.send(
            JSON.stringify({
              type: "error",
              message: "SSH connection timeout",
            }),
          );
          if (c.currentSessionId) {
            c.sessionManager.destroySession(c.currentSessionId);
            c.currentSessionId = null;
          }
          cleanupAuthState(a.connectionTimeout);
        }
      };

      // Reassigned when an auth provider's onBanner holds the connection open
      // (Tailscale SSH check mode), so the short connect timeout does not tear
      // down a connection the server is deliberately waiting on.
      a.connectionTimeout = setTimeout(a.onConnectionTimeout, 120000);

      a.bannerHoldPending = false;
      a.authRetries = 0;
      a.isAuthRetrying = false;
      a.prepared = null;
      a.connectTarget = null;
      a.clearOnlineStatus = null;

      a.resolvedHostData = null;

      if (a.id && c.userId) {
        try {
          // Prefer the sync identity. A numeric id belongs to whichever database
          // produced it, so on a sync server it names a different host than the
          // desktop app meant; syncId is the same string on both sides.
          // allowMissingLogin is newer than the SDK types; older cores ignore it.
          a.resolvedHostData = (await c.ctx.ssh.resolveHost(a.id, {
            syncId: a.hostSyncId,
            allowMissingLogin: true,
          } as { syncId?: string | null })) as unknown as
            typeof a.resolvedHostData | null;

          if (
            (a.resolvedHostData as { loginRequired?: boolean } | null)
              ?.loginRequired === true
          ) {
            c.ws.send(
              JSON.stringify({
                type: "error",
                message: HOST_LOGIN_REQUIRED_MESSAGE,
              }),
            );
            cleanupAuthState(a.connectionTimeout);
            return;
          }

          if (a.hostSyncId && !a.resolvedHostData) {
            c.sshLogger.error(
              "Refusing to connect: host is not known to this server",
              undefined,
              {
                operation: "ssh_connect_host_sync_id_unknown",
                hostId: a.id,
                userId: c.userId,
              },
            );
            c.ws.send(
              JSON.stringify({
                type: "error",
                message: HOST_NOT_ON_THIS_SERVER_MESSAGE,
              }),
            );
            cleanupAuthState(a.connectionTimeout);
            return;
          }

          // Older clients send only the numeric id, which cannot be trusted to
          // mean the same host here. Everything below is taken from the row it
          // lands on -- the address, the credentials, the jump hosts, the stored
          // host key -- so compare the address before using any of it.
          if (
            !a.hostSyncId &&
            hostAddressMismatch(a.clientIp, a.resolvedHostData?.ip)
          ) {
            c.sshLogger.error(
              "Refusing to connect: host id resolves to a different address here",
              undefined,
              {
                operation: "ssh_connect_host_id_mismatch",
                hostId: a.id,
                userId: c.userId,
                clientIp: a.clientIp,
                resolvedIp: a.resolvedHostData?.ip,
              },
            );
            c.ws.send(
              JSON.stringify({
                type: "error",
                message: HOST_ADDRESS_MISMATCH_MESSAGE,
              }),
            );
            cleanupAuthState(a.connectionTimeout);
            return;
          }

          if (a.resolvedHostData) {
            const resolvedJumpHosts = resolveServerJumpHosts(
              a.hostConfig.jumpHosts,
              a.resolvedHostData.jumpHosts,
              a.hostSyncId,
            );
            if (resolvedJumpHosts !== a.hostConfig.jumpHosts) {
              a.hostConfig.jumpHosts = resolvedJumpHosts;
              a.sendLog(
                "jump",
                "info",
                `Loaded ${resolvedJumpHosts?.length ?? 0} jump host(s) from server-side host data`,
              );
            }

            if (a.resolvedHostData.useSocks5) {
              a.hostConfig.useSocks5 = a.resolvedHostData.useSocks5;
              a.hostConfig.socks5Host = a.resolvedHostData.socks5Host;
              a.hostConfig.socks5Port = a.resolvedHostData.socks5Port;
              a.hostConfig.socks5Username = a.resolvedHostData.socks5Username;
              a.hostConfig.socks5Password = a.resolvedHostData.socks5Password;
              a.hostConfig.socks5ProxyChain =
                a.resolvedHostData.socks5ProxyChain;
            }

            if (!a.hostConfig.sshOptions && a.resolvedHostData.sshOptions) {
              a.hostConfig.sshOptions = a.resolvedHostData.sshOptions;
            }

            if (
              (!a.hostConfig.portKnockSequence ||
                a.hostConfig.portKnockSequence.length === 0) &&
              a.resolvedHostData.portKnockSequence &&
              a.resolvedHostData.portKnockSequence.length > 0
            ) {
              a.hostConfig.portKnockSequence =
                a.resolvedHostData.portKnockSequence;
              a.sendLog(
                "port_knock",
                "info",
                `Loaded ${a.resolvedHostData.portKnockSequence.length} port knock(s) from server-side host data`,
              );
            }
          }
        } catch (error) {
          // A secret reference that needs the user to unlock a vault first
          // (Termix 26.11.3) comes back like a connect policy answer.
          const access = error as {
            code?: unknown;
            requestTab?: unknown;
            requestKind?: unknown;
          };
          if (
            access?.code === "access-required" &&
            typeof access.requestTab === "string"
          ) {
            const message = getErrorMessage(error);
            a.sendLog("auth", "error", message);
            cleanupAuthState(a.connectionTimeout);
            c.ws.send(
              JSON.stringify({
                type: "access_required",
                code: access.code,
                message,
                requestTab: access.requestTab,
                requestKind:
                  typeof access.requestKind === "string"
                    ? access.requestKind
                    : null,
                hostId: a.id,
              }),
            );
            return;
          }
          c.sshLogger.warn(
            `Failed to resolve server-side host data for ${a.id}`,
            {
              operation: "ssh_host_data",
              hostId: a.id,
              error: getErrorMessage(error),
            },
          );
        }
      }

      a.serverHostId = resolveServerHostId(a.id, a.resolvedHostData);

      a.autoTmuxEnabled = false;
      a.autoTmuxAskWhenOne = false;
      if (a.serverHostId != null) {
        try {
          a.autoTmuxEnabled =
            (await c.ctx.settings.getHost(
              a.serverHostId,
              HOST_KEYS.autoTmux,
            )) === true;
          a.autoTmuxAskWhenOne =
            a.autoTmuxEnabled &&
            (await c.ctx.settings.getHost(
              a.serverHostId,
              HOST_KEYS.autoTmuxAskWhenOne,
            )) === true;
        } catch {
          a.autoTmuxEnabled = false;
        }
      }

      // X11 needs the host's switch and an X server the admin named.
      a.x11Display = null;
      if (a.serverHostId != null) {
        try {
          if (
            (await c.ctx.settings.getHost(
              a.serverHostId,
              HOST_KEYS.forwardX11,
            )) === true
          ) {
            a.x11Display = parseDisplay(
              await c.ctx.settings.get(ADMIN_KEYS.x11Display),
            );
            if (!a.x11Display) {
              a.sendLog(
                "shell",
                "warning",
                "X11 forwarding is on for this host, but no X server is set in Settings, SSH Terminal",
              );
            }
          }
        } catch {
          a.x11Display = null;
        }
      }

      a.tunnel = await resolveTunnelSettings(
        a.serverHostId != null
          ? (key) => c.ctx.settings.getHost(a.serverHostId, key)
          : null,
        (a.hostConfig as Record<string, unknown>).pluginSettings,
      );
      a.cloudflareTunnelEnabled = a.tunnel.enabled;
      a.cfTunnelHostname = a.tunnel.hostname;
      a.cfTunnelPort = a.tunnel.port;
      a.cfTunnelClientId = a.tunnel.clientId;
      a.cfTunnelClientSecret = a.tunnel.clientSecret;

      // A host saved as "$ask" logs in as whoever the person typed. Only
      // people who can edit the host can save that, so it is their choice.
      if (a.resolvedHostData && isAskUsername(a.resolvedHostData.username)) {
        const typed = String(a.clientUsername ?? "").trim();
        if (!isValidLoginName(typed)) {
          c.ws.send(
            JSON.stringify({
              type: "error",
              message: "Type the username to log in as",
            }),
          );
          cleanupAuthState(a.connectionTimeout);
          return;
        }
        a.resolvedHostData = { ...a.resolvedHostData, username: typed };
        a.username = typed;
      }

      // Resolve credentials server-side when frontend doesn't provide them
      a.resolvedCredentials = {
        username: a.username,
        password: a.password,
        key: a.key,
        keyPassword: a.keyPassword,
        keyType: a.keyType,
        authType: a.authType,
        certPublicKey: undefined as string | undefined,
      };
      a.authMethodNotAvailable = false;
      if (a.id && c.userId && !a.password && !a.key) {
        try {
          if (a.resolvedHostData) {
            a.ip = a.resolvedHostData.ip || a.ip;
            a.port = a.resolvedHostData.port || a.port;
            a.username = a.resolvedHostData.username || a.username;
            a.resolvedCredentials = {
              username: a.resolvedHostData.username || a.username,
              password: a.resolvedHostData.password,
              key: a.resolvedHostData.key,
              keyPassword: a.keyPassword || a.resolvedHostData.keyPassword,
              keyType: a.resolvedHostData.keyType,
              authType: a.resolvedHostData.authType,
              certPublicKey: a.resolvedHostData.certPublicKey as
                string | undefined,
            };
            a.sendLog(
              "auth",
              "info",
              "Credentials resolved from server-side host data",
            );
          }
        } catch (error) {
          c.sshLogger.warn(`Failed to resolve host credentials for ${a.id}`, {
            operation: "ssh_credentials",
            hostId: a.id,
            error: getErrorMessage(error),
          });
        }
      } else if (a.credentialId && a.id && c.userId) {
        try {
          if (a.resolvedHostData) {
            a.ip = a.resolvedHostData.ip || a.ip;
            a.port = a.resolvedHostData.port || a.port;
            a.username = a.resolvedHostData.username || a.username;
            a.resolvedCredentials = {
              username: a.resolvedHostData.username || a.username,
              password: a.resolvedHostData.password,
              key: a.resolvedHostData.key,
              // Preserve user-supplied keyPassword (e.g. from passphrase dialog) over the empty DB value
              keyPassword: a.keyPassword || a.resolvedHostData.keyPassword,
              keyType: a.resolvedHostData.keyType,
              authType: a.resolvedHostData.authType,
              certPublicKey: a.resolvedHostData.certPublicKey as
                string | undefined,
            };
          }
        } catch (error) {
          c.sshLogger.warn(`Failed to resolve credentials for host ${a.id}`, {
            operation: "ssh_credentials",
            hostId: a.id,
            credentialId: a.credentialId,
            error: getErrorMessage(error),
          });
        }
      }

      if (a.hostConfig.passwordFallbackOnly && a.resolvedCredentials.password) {
        a.resolvedCredentials = {
          ...a.resolvedCredentials,
          key: undefined,
          keyPassword: undefined,
          keyType: undefined,
          certPublicKey: undefined,
          authType: "password",
        };
      }

      a.connectsViaJumpHosts = !!(
        a.hostConfig.jumpHosts &&
        a.hostConfig.jumpHosts.length > 0 &&
        a.hostConfig.userId
      );

      a.connectHost = a.ip;
      a.dnsFailure = null;
      if (a.connectsViaJumpHosts) {
        // The target is only reachable through the jump host's network (e.g. a
        // VPN-only address), so DNS must be resolved there, not on this host.
        a.sendLog(
          "dns",
          "info",
          `Skipping local address resolution of ${a.ip} (resolved by jump host)`,
        );
      } else if (a.cloudflareTunnelEnabled) {
        const cfEndpoint = normalizeCloudflareEndpoint(
          a.cfTunnelHostname || a.ip,
          a.cfTunnelPort || 443,
        );
        a.sendLog(
          "dns",
          "info",
          `Routing connection through Cloudflare Tunnel (${cfEndpoint.hostname})`,
        );
      } else {
        a.sendLog("dns", "info", `Starting address resolution of ${a.ip}`);
        try {
          const resolution = await resolveHostForSshConnect(
            a.ip,
            a.hostConfig.sshOptions?.ipFamily,
          );
          a.connectHost = resolution.host;
          if (
            resolution.resolvedAddress &&
            resolution.resolvedAddress !== a.ip
          ) {
            a.sendLog(
              "dns",
              "success",
              `Resolved ${a.ip} to ${resolution.resolvedAddress}`,
              { attempts: resolution.attempts },
            );
          }
        } catch (error) {
          // A transport provider (like a relay through the linked server) may
          // still reach the host, so the error only counts on a direct connect.
          a.dnsFailure = error;
          a.sendLog(
            "dns",
            "info",
            `Could not resolve ${a.ip} here, checking for a relay`,
          );
        }
      }
      if (!a.cloudflareTunnelEnabled) {
        a.sendLog("tcp", "info", `Connecting to ${a.ip} port ${a.port}`);
      } else {
        const cfEndpoint = normalizeCloudflareEndpoint(
          a.cfTunnelHostname || a.ip,
          a.cfTunnelPort || 443,
        );
        a.sendLog(
          "tcp",
          "info",
          `Connecting via Cloudflare Tunnel to ${cfEndpoint.hostname}:${cfEndpoint.port}`,
        );
      }

      // A provider can hold the handshake open pending an out-of-band step
      // (Tailscale SSH check mode delivers its re-auth URL as an auth banner,
      // then blocks while the user logs in via the browser).
      c.sshConn.on(
        "banner",
        c.bind(async (banner: string) => {
          if (!a.prepared?.onBanner) return;
          // A provider in a plugin process answers with a Promise.
          const decision = await Promise.resolve(
            a.prepared.onBanner(banner),
          ).catch(() => undefined);
          if (!decision) return;

          const authType = a.prepared.authType;

          if (decision.action === "hold") {
            a.bannerHoldPending = true;
            clearTimeout(a.connectionTimeout);
            a.connectionTimeout = setTimeout(
              a.onConnectionTimeout,
              decision.timeoutMs,
            );
            a.sendLog("auth", "info", decision.message);
            c.ws.send(
              JSON.stringify({
                type: `${authType}_check_required`,
                hostId: a.id,
                ...decision.details,
              }),
            );
            return;
          }

          if (a.bannerHoldPending) {
            a.bannerHoldPending = false;
            a.sendLog("auth", "info", `${authType} check completed`);
            c.ws.send(
              JSON.stringify({
                type: `${authType}_check_completed`,
                hostId: a.id,
                ...decision.details,
              }),
            );
          }
        }),
      );

      c.sshConn.on(
        "ready",
        c.bind(() => {
          // The tab closed during the handshake: nobody will attach, so
          // don't open a shell that would sit detached until the timeout.
          if (c.ws.readyState !== WebSocket.OPEN) {
            clearTimeout(a.connectionTimeout);
            a.pendingConn.end();
            return;
          }
          if (a.serverHostId != null) {
            a.clearOnlineStatus ??= c.ctx.hosts.trackSession(a.serverHostId);
          }
          clearTimeout(a.connectionTimeout);
          a.isAuthRetrying = false;
          if (a.bannerHoldPending) {
            a.bannerHoldPending = false;
            c.ws.send(
              JSON.stringify({
                type: `${a.prepared?.authType}_check_completed`,
                hostId: a.id,
              }),
            );
          }
          c.sshLogger.success("SSH connection established", {
            operation: "terminal_ssh_connected",
            sessionId: c.sessionId,
            userId: c.userId,
            hostId: a.id,
            ip: a.ip,
          });

          // SSH callbacks use the session owner for deferred audit work.
          void c
            .asSessionOwner(async () => {
              await c.ctx.audit.record({
                action: "ssh_connect",
                resourceType: "host",
                resourceId: String(a.id),
                resourceName: `${a.username}@${a.ip}:${a.port}`,
                success: true,
              });
            })
            .catch((error) => {
              c.sshLogger.warn("Failed to record the SSH connect audit entry", {
                operation: "audit_record_error",
                hostId: a.id,
                error: getErrorMessage(error),
              });
            });
          if (c.totpPromptSent) {
            c.authLogger.success(
              "TOTP verification successful for SSH session",
              {
                operation: "terminal_totp_success",
                sessionId: c.sessionId,
                userId: c.userId,
                hostId: a.id,
              },
            );
          }
          a.sendLog("handshake", "success", "SSH handshake completed");
          a.sendLog(
            "auth",
            "success",
            `Authentication successful for ${a.username}`,
          );
          a.sendLog("connected", "success", "Connection established");

          const hostDisplayName = `${a.username}@${a.ip}:${a.port}`;
          const tabInstanceId = a.hostConfig.instanceId;
          // The recordings.writer provider decides per host and user.
          const sessionLoggingEnabled = true;
          c.currentSessionId = c.sessionManager.createSession(
            c.userId,
            a.id,
            hostDisplayName,
            data.cols,
            data.rows,
            tabInstanceId,
            sessionLoggingEnabled,
          );
          const createdSession = c.sessionManager.getSession(
            c.currentSessionId,
          );
          if (createdSession && !createdSession.hostSyncId) {
            createdSession.hostSyncId = a.hostSyncId ?? null;
          }

          // If createSession returned an existing live session (duplicate tabInstanceId),
          // close the newly-established SSH connection and attach this WS to the live session instead.
          const existingSession = c.sessionManager.getSession(
            c.currentSessionId,
          );
          if (
            existingSession &&
            existingSession.sshStream &&
            !existingSession.sshStream.destroyed &&
            existingSession.sshConn !== c.sshConn
          ) {
            const reusedSessionId = c.currentSessionId;
            c.sshLogger.info(
              "Reusing existing live session after duplicate connectToHost, closing new SSH conn",
              {
                operation: "terminal_reuse_existing_session",
                sessionId: reusedSessionId,
                tabInstanceId,
                userId: c.userId,
              },
            );
            // Null out currentSessionId before ending the duplicate connection so
            // the sshConn "close" handler does not destroy the reused session.
            // Set isDuplicateConnDiscarded so the close handler does not send a
            // "disconnected" message to the new WS that is now attached to the live session.
            // Null out currentSessionId before ending the duplicate connection so
            // the sshConn "close" handler does not destroy the reused session.
            // Set isDuplicateConnDiscarded so the close handler exits without
            // sending a "disconnected" message to the new WS.
            c.currentSessionId = null;
            c.isDuplicateConnDiscarded = true;
            clearTimeout(a.connectionTimeout);
            try {
              c.sshConn?.end();
            } catch {
              /* ignore */
            }
            try {
              c.lastJumpClient?.end();
            } catch {
              /* ignore */
            }
            c.lastJumpClient = null;
            c.sshConn = null;
            c.sshStream = null;

            // Point this WS handler's closure at the live session so the input
            // handler can forward keystrokes via currentSessionId.
            c.currentSessionId = reusedSessionId;
            c.sshStream = existingSession.sshStream;
            c.sshConn = existingSession.sshConn;
            c.isConnecting = false;
            c.isConnected = true;
            c.sessionManager.attachWs(
              reusedSessionId,
              c.userId,
              c.ws,
              tabInstanceId,
            );

            const buffered = stripTerminalQueries(
              c.sessionManager.getBuffer(existingSession),
            );
            if (buffered) {
              c.ws.send(JSON.stringify({ type: "data", data: buffered }));
            }
            c.ws.send(
              JSON.stringify({
                type: "sessionCreated",
                sessionId: reusedSessionId,
              }),
            );
            c.ws.send(
              JSON.stringify({
                type: "sessionAttached",
                sessionId: reusedSessionId,
                tmuxSession: tmuxSessionOf(existingSession),
              }),
            );
            c.ws.send(
              JSON.stringify({
                type: "connected",
                message: "Session reattached",
              }),
            );
            return;
          }

          c.sshLogger.info("Terminal session created after SSH ready", {
            operation: "terminal_session_created",
            sessionId: c.currentSessionId,
            userId: c.userId,
            hostId: a.id,
            tabInstanceId,
            ip: a.ip,
            port: a.port,
          });

          const conn = c.sshConn;

          if (!conn || c.isCleaningUp || !c.sshConn) {
            c.sshLogger.warn(
              "SSH connection was cleaned up before shell could be created",
              {
                operation: "ssh_shell",
                hostId: a.id,
                ip: a.ip,
                port: a.port,
                username: a.username,
                isCleaningUp: c.isCleaningUp,
                connNull: !conn,
                sshConnNull: !c.sshConn,
              },
            );
            c.ws.send(
              JSON.stringify({
                type: "error",
                message:
                  "SSH connection was closed before terminal could be created",
              }),
            );
            if (c.currentSessionId) {
              c.sessionManager.destroySession(c.currentSessionId);
              c.currentSessionId = null;
            }
            cleanupAuthState(a.connectionTimeout);
            return;
          }

          c.isShellInitializing = true;
          c.isConnecting = false;
          c.isConnected = true;

          if (!c.sshConn) {
            c.sshLogger.error(
              "SSH connection became null right before shell creation",
              {
                operation: "ssh_shell",
                hostId: a.id,
              },
            );
            c.ws.send(
              JSON.stringify({
                type: "error",
                message: "SSH connection lost during setup",
              }),
            );
            c.isShellInitializing = false;
            if (c.currentSessionId) {
              c.sessionManager.destroySession(c.currentSessionId);
              c.currentSessionId = null;
            }
            cleanupAuthState(a.connectionTimeout);
            return;
          }

          c.sshLogger.info("Creating shell", {
            operation: "ssh_shell_start",
            hostId: a.id,
            ip: a.ip,
            port: a.port,
            username: a.username,
          });

          let shellCallbackReceived = false;
          const shellTimeout = setTimeout(() => {
            if (!shellCallbackReceived && c.isShellInitializing) {
              c.sshLogger.error(
                "Shell creation timeout - no response from server",
                {
                  operation: "ssh_shell_timeout",
                  hostId: a.id,
                  ip: a.ip,
                  port: a.port,
                  username: a.username,
                },
              );
              c.isShellInitializing = false;
              c.ws.send(
                JSON.stringify({
                  type: "error",
                  message:
                    "Shell creation timeout. The server may not support interactive shells or the connection was interrupted.",
                }),
              );
              if (c.currentSessionId) {
                c.sessionManager.destroySession(c.currentSessionId);
                c.currentSessionId = null;
              }
              cleanupAuthState(a.connectionTimeout);
            }
          }, 15000);

          if (a.x11Display) {
            const stopX11 = bridgeX11(conn as never, a.x11Display, (error) =>
              c.sshLogger.warn("X11 channel could not reach the X server", {
                operation: "ssh_x11",
                hostId: a.id,
                error: getErrorMessage(error),
              }),
            );
            conn.once("close", stopX11);
          }

          conn.shell(
            {
              rows: data.rows,
              cols: data.cols,
              term: "xterm-256color",
            } as PseudoTtyOptions,
            a.x11Display
              ? { x11: { single: false, screen: a.x11Display.screen } }
              : {},
            c.bind((err: Error | undefined, stream: ClientChannel) => {
              shellCallbackReceived = true;
              clearTimeout(shellTimeout);
              c.isShellInitializing = false;

              if (err) {
                c.sshLogger.error("Shell error", err, {
                  operation: "ssh_shell",
                  hostId: a.id,
                  ip: a.ip,
                  port: a.port,
                  username: a.username,
                });
                c.ws.send(
                  JSON.stringify({
                    type: "error",
                    message: "Shell error: " + err.message,
                  }),
                );
                if (c.currentSessionId) {
                  c.sessionManager.destroySession(c.currentSessionId);
                  c.currentSessionId = null;
                }
                cleanupAuthState(a.connectionTimeout);
                return;
              }

              c.sshStream = stream;
              // Keys go out at once, like OpenSSH does for a terminal.
              c.sshConn?.setNoDelay(true);
              c.sshLogger.success("Terminal shell channel opened", {
                operation: "terminal_shell_opened",
                sessionId: c.sessionId,
                userId: c.userId,
                hostId: a.id,
                termType: "xterm-256color",
              });

              if (c.currentSessionId) {
                c.sessionManager.setSSHState(
                  c.currentSessionId,
                  c.sshConn!,
                  stream,
                  c.lastJumpClient,
                );
                c.sessionManager.attachWs(c.currentSessionId, c.userId, c.ws);

                c.ws.send(
                  JSON.stringify({
                    type: "sessionCreated",
                    sessionId: c.currentSessionId,
                  }),
                );

                c.sshLogger.info("Session ready for persistence", {
                  operation: "session_ready",
                  sessionId: c.currentSessionId,
                  userId: c.userId,
                  hostId: a.id,
                });
              }

              const boundSessionId = c.currentSessionId;
              // A single TCP/SSH packet boundary can split a multi-byte UTF-8
              // character (e.g. the box-drawing glyphs mc/htop use for borders).
              // Buffer.toString("utf-8") on each chunk independently replaces the
              // split bytes with U+FFFD, which shows up as corrupted/inserted
              // characters. StringDecoder carries incomplete trailing bytes over
              // to the next chunk so multi-byte characters decode correctly.
              const decoder = new StringDecoder("utf-8");
              const zmodem = new ZmodemGate();
              zmodem.enable(data.zmodem === true);
              if (boundSessionId) c.zmodemGates.set(boundSessionId, zmodem);

              stream.on("data", (chunk: Buffer) => {
                const parts = zmodem.split(chunk);
                if (parts.text) sendText(parts.text);
                if (parts.binary) {
                  // Only the owner's tab runs the transfer, and it never goes
                  // into the replay buffer or a recording.
                  c.sessionManager.broadcast(
                    boundSessionId!,
                    { type: "zdata", data: parts.binary.toString("base64") },
                    (participant) => participant.isOwner,
                  );
                  c.sessionManager.applyBackpressure(boundSessionId!, stream);
                }
              });

              const sendText = (data: Buffer) => {
                try {
                  const utf8String = decoder.write(data);

                  if (!utf8String) return;

                  const session = c.sessionManager.getSession(boundSessionId);
                  if (session) {
                    c.sessionManager.bufferOutput(boundSessionId!, utf8String);
                    c.sessionManager.broadcast(boundSessionId!, {
                      type: "data",
                      data: utf8String,
                    });
                    c.sessionManager.applyBackpressure(boundSessionId!, stream);
                  }
                } catch (error) {
                  c.sshLogger.error("Error encoding terminal data", error, {
                    operation: "terminal_data_encoding",
                    hostId: a.id,
                    dataLength: data.length,
                  });
                  const fallback = data.toString("latin1");
                  const session = c.sessionManager.getSession(boundSessionId);
                  if (session) {
                    c.sessionManager.bufferOutput(boundSessionId!, fallback);
                    c.sessionManager.broadcast(boundSessionId!, {
                      type: "data",
                      data: fallback,
                    });
                  }
                }
              };

              stream.on("close", (code: number | null) => {
                if (boundSessionId) c.zmodemGates.delete(boundSessionId);
                const session = c.sessionManager.getSession(boundSessionId);
                if (session) {
                  if (code != null) {
                    c.sessionManager.broadcast(boundSessionId!, {
                      type: "session_ended",
                      code,
                    });
                  } else {
                    c.sessionManager.broadcast(boundSessionId!, {
                      type: "disconnected",
                      message: "Connection lost",
                      graceful: true,
                    });
                  }
                }
                if (boundSessionId) {
                  c.sessionManager.destroySession(boundSessionId);
                  if (c.currentSessionId === boundSessionId) {
                    c.currentSessionId = null;
                  }
                }
              });

              stream.on("error", (err: Error) => {
                c.sshLogger.error("SSH stream error", err, {
                  operation: "ssh_stream",
                  hostId: a.id,
                  ip: a.ip,
                  port: a.port,
                  username: a.username,
                });
                const session = c.sessionManager.getSession(boundSessionId);
                if (session) {
                  c.sessionManager.broadcast(boundSessionId!, {
                    type: "error",
                    message: "SSH stream error: " + err.message,
                  });
                }
              });

              const autoTmux = a.autoTmuxEnabled;

              // Helper to run initialPath/executeCommand after the shell
              // (or tmux session) is ready
              const runPostShellCommands = (delay: number) => {
                setTimeout(() => {
                  if (a.initialPath && a.initialPath.trim() !== "") {
                    const cdCommand = cdCommandFor(a.initialPath);
                    if (cdCommand) stream.write(cdCommand);
                  }
                  if (a.executeCommand && a.executeCommand.trim() !== "") {
                    setTimeout(() => {
                      stream.write(`${a.executeCommand}\r`);
                    }, 300);
                  }
                }, delay);
              };

              // The tmux service is another plugin's, reached asynchronously.
              void (async () => {
                const tmux =
                  (a.tmuxAttachSession || autoTmux) && conn
                    ? await c.deps.getTmux().catch(() => null)
                    : null;
                const shell = tmuxHandle(conn, stream);
                if (a.tmuxAttachSession && conn && tmux) {
                  // Direct attach (tmux monitor): the session is known to exist, so
                  // skip detection and reuse the same path as the manual
                  // "tmux_attach" websocket message.
                  void tmux
                    .attachOrCreate(
                      shell,
                      a.tmuxAttachSession,
                      undefined,
                      a.serverHostId ?? a.id,
                    )
                    .catch(() => {});
                  {
                    const session = c.sessionManager.getSession(boundSessionId);
                    if (session) {
                      session.tmuxSessionName = a.tmuxAttachSession;
                      session.tmuxSessionCreated = null;
                    }
                  }
                  c.sshLogger.info("Attached to requested tmux session", {
                    operation: "tmux_direct_attach",
                    sessionName: a.tmuxAttachSession,
                    hostId: a.id,
                  });
                  c.ws.send(
                    JSON.stringify({
                      type: "tmux_session_attached",
                      sessionName: a.tmuxAttachSession,
                    }),
                  );
                } else if (autoTmux && conn && tmux) {
                  (async () => {
                    try {
                      const detection = await tmux.detect(shell);
                      // A tab whose session ended goes back to the tmux
                      // session it was showing, however many the host has.
                      const previous = a.tmuxReattach
                        ? findTmuxSession(detection.sessions, a.tmuxReattach)
                        : null;
                      const plan = previous
                        ? "attach"
                        : planTmuxAttach(
                            detection.sessions,
                            a.autoTmuxAskWhenOne,
                          );
                      if (!detection.available) {
                        c.sshLogger.warn("tmux not found on remote host", {
                          operation: "tmux_detection",
                          hostId: a.id,
                        });
                        c.ws.send(
                          JSON.stringify({
                            type: "tmux_unavailable",
                            message:
                              "tmux is not installed on the remote host. Falling back to standard shell.",
                          }),
                        );
                        runPostShellCommands(0);
                      } else if (plan === "create") {
                        const newName = `termix-${a.id}-${Date.now().toString(36).slice(-4)}`;
                        void tmux
                          .attachOrCreate(
                            shell,
                            undefined,
                            newName,
                            a.serverHostId ?? a.id,
                          )
                          .catch(() => {});
                        const confirmed = await tmux.waitForSession(
                          shell,
                          newName,
                        );
                        const created = await tmuxCreatedAt(
                          tmux,
                          shell,
                          confirmed,
                        );
                        const session =
                          c.sessionManager.getSession(boundSessionId);
                        if (session) {
                          session.tmuxSessionName = confirmed;
                          session.tmuxSessionCreated = created ?? null;
                        }
                        c.sshLogger.info("Created new tmux session", {
                          operation: "tmux_new_session",
                          sessionName: confirmed,
                          hostId: a.id,
                        });
                        c.ws.send(
                          JSON.stringify({
                            type: "tmux_session_created",
                            sessionName: confirmed,
                            created,
                          }),
                        );
                        runPostShellCommands(0);
                      } else if (plan === "attach") {
                        const target = previous ?? detection.sessions[0];
                        const sessionName = target.name;
                        void tmux
                          .attachOrCreate(
                            shell,
                            sessionName,
                            undefined,
                            a.serverHostId ?? a.id,
                          )
                          .catch(() => {});
                        const session =
                          c.sessionManager.getSession(boundSessionId);
                        if (session) {
                          session.tmuxSessionName = sessionName;
                          session.tmuxSessionCreated = target.created ?? null;
                        }
                        c.sshLogger.info(
                          previous
                            ? "Reattached to the tab's tmux session"
                            : "Auto-attached to the only tmux session",
                          {
                            operation: previous
                              ? "tmux_reattach"
                              : "tmux_auto_attach",
                            sessionName,
                            hostId: a.id,
                          },
                        );
                        c.ws.send(
                          JSON.stringify({
                            type: "tmux_session_attached",
                            sessionName,
                            created: target.created,
                          }),
                        );
                        // Reattaching: the session has its own state, so
                        // initialPath/executeCommand are not re-run in it.
                      } else {
                        c.sshLogger.info(
                          "Multiple tmux sessions found, sending list to frontend",
                          {
                            operation: "tmux_sessions_available",
                            sessions: detection.sessions,
                            hostId: a.id,
                          },
                        );
                        c.ws.send(
                          JSON.stringify({
                            type: "tmux_sessions_available",
                            sessions: detection.sessions,
                          }),
                        );
                        // Commands deferred until user picks a session
                      }
                    } catch (error) {
                      c.sshLogger.error("tmux detection failed", error, {
                        operation: "tmux_detection_error",
                        hostId: a.id,
                      });
                      // Fallback: run commands in plain shell
                      runPostShellCommands(0);
                    }
                  })();
                } else {
                  // No tmux -- run commands directly as before
                  runPostShellCommands(0);
                }
              })();

              // Only a brand new shell runs the post connect setup. A
              // reattach or a joined share must not type it again.
              c.ws.send(
                JSON.stringify({
                  type: "connected",
                  message: "SSH connected",
                  newSession: true,
                }),
              );

              if (a.id && c.userId) {
                const hostName =
                  a.resolvedHostData?.userId === c.userId &&
                  typeof a.resolvedHostData?.name === "string" &&
                  a.resolvedHostData.name
                    ? a.resolvedHostData.name
                    : `${a.username}@${a.ip}:${a.port}`;
                void c
                  .asSessionOwner(async () => {
                    try {
                      await c.ctx.events.emit("host.login", {
                        hostId: a.id,
                        userId: c.userId,
                        sshUser: a.username,
                        fromIp: c.connection.clientIp,
                      });
                    } catch (error) {
                      c.sshLogger.warn("Failed to dispatch login event", {
                        operation: "login_event_dispatch_error",
                        hostId: a.id,
                        error: getErrorMessage(error),
                      });
                    }
                    await c.ctx.hosts.recordActivity(
                      a.id,
                      "terminal",
                      hostName,
                    );
                  })
                  .catch((error) => {
                    c.sshLogger.warn("Failed to log terminal activity", {
                      operation: "activity_log_error",
                      userId: c.userId,
                      hostId: a.id,
                      error: getErrorMessage(error),
                    });
                  });
              }
            }),
          );
        }),
      );

      c.sshConn.on(
        "error",
        c.bind(async (err: Error) => {
          clearTimeout(a.connectionTimeout);

          a.sendLog("error", "error", `Connection error: ${err.message}`);

          c.sshLogger.error("SSH connection error", err, {
            operation: "ssh_connect",
            hostId: a.id,
            ip: a.ip,
            port: a.port,
            username: a.username,
            authType: a.resolvedCredentials.authType,
            browserSignInId: c.browserSignInId,
            isKeyboardInteractive: c.isKeyboardInteractive,
            hasKeyboardInteractiveFinish: !!c.keyboardInteractiveFinish,
          });

          // The provider decides what an auth failure means: clear a cached
          // certificate and ask for a new sign-in, retry once, or give up with
          // its own message.
          const followUp = await authFollowUp(a.prepared?.onAuthFailed, {
            error: err,
            retries: a.authRetries,
            canRetry: !a.connectConfig.sock && !a.bannerHoldPending,
            methodNotAvailable: a.authMethodNotAvailable,
          });

          if (followUp?.status === "interaction-required") {
            if (c.currentSessionId) {
              c.sessionManager.destroySession(c.currentSessionId);
              c.currentSessionId = null;
            }
            cleanupAuthState(a.connectionTimeout);
            a.sendLog("auth", "error", followUp.message);
            c.ws.send(
              JSON.stringify({
                type: `${followUp.interaction}_auth_required`,
                hostId: a.id,
                message: followUp.message,
              }),
            );
            return;
          }

          if (
            err.message.includes("Cannot parse privateKey") &&
            err.message.includes("no passphrase")
          ) {
            a.sendLog(
              "auth",
              "error",
              "SSH key is encrypted but no passphrase was provided",
            );
            c.isAwaitingAuthCredentials = true;
            if (c.currentSessionId) {
              c.sessionManager.destroySession(c.currentSessionId);
              c.currentSessionId = null;
            }
            cleanupAuthState(a.connectionTimeout);
            c.ws.send(
              JSON.stringify({
                type: "passphrase_required",
                message:
                  "The SSH key is encrypted. Please enter the passphrase to unlock it.",
              }),
            );
            return;
          }

          if (followUp?.status === "retry") {
            a.authRetries++;
            a.sendLog("auth", "info", followUp.message);
            c.sshLogger.info("Retrying SSH auth with provider changes", {
              operation: "ssh_auth_retry",
              hostId: a.id,
              userId: c.userId,
            });

            clearTimeout(a.connectionTimeout);
            a.connectionTimeout = setTimeout(
              a.onConnectionTimeout,
              (a.connectConfig.readyTimeout as number | undefined) ?? 120000,
            );

            Object.assign(a.connectConfig, followUp.patch);

            // ssh2's connect() ends an open socket and reconnects on close, keeping
            // every listener attached, so the same client can be reused here.
            a.isAuthRetrying = true;
            c.sshConn.connect(a.connectConfig);
            return;
          }

          if (followUp?.status === "error") {
            a.sendLog("auth", "error", followUp.message);
            if (c.currentSessionId) {
              c.sessionManager.destroySession(c.currentSessionId);
              c.currentSessionId = null;
            }
            cleanupAuthState(a.connectionTimeout);
            c.ws.send(
              JSON.stringify({ type: "error", message: followUp.message }),
            );
            return;
          }

          if (
            a.authMethodNotAvailable &&
            a.resolvedCredentials.authType === "none" &&
            !c.isKeyboardInteractive
          ) {
            a.sendLog(
              "auth",
              "error",
              "Server does not support keyboard-interactive authentication",
            );
            c.isAwaitingAuthCredentials = true;
            if (c.currentSessionId) {
              c.sessionManager.destroySession(c.currentSessionId);
              c.currentSessionId = null;
            }
            cleanupAuthState(a.connectionTimeout);
            c.ws.send(
              JSON.stringify({
                type: "auth_method_not_available",
                message:
                  "The server does not support keyboard-interactive authentication. Please provide credentials.",
              }),
            );
            return;
          }

          if (
            a.resolvedCredentials.authType === "none" &&
            err.message.includes(
              "All configured authentication methods failed",
            ) &&
            !c.isKeyboardInteractive
          ) {
            c.isAwaitingAuthCredentials = true;
            if (c.currentSessionId) {
              c.sessionManager.destroySession(c.currentSessionId);
              c.currentSessionId = null;
            }
            cleanupAuthState(a.connectionTimeout);
            c.ws.send(
              JSON.stringify({
                type: "auth_method_not_available",
                message:
                  "The server does not support keyboard-interactive authentication. Please provide credentials.",
              }),
            );
            return;
          }

          if (
            c.isKeyboardInteractive &&
            c.keyboardInteractiveFinish &&
            err.message.includes("All configured authentication methods failed")
          ) {
            c.sshLogger.warn(
              "Authentication error during keyboard-interactive - SKIPPING cleanup, waiting for user response",
              {
                operation: "ssh_error_during_keyboard_interactive_skip_cleanup",
                hostId: a.id,
                error: err.message,
              },
            );
            resetConnectionState();
            return;
          }

          c.sshLogger.error("Proceeding with cleanup after error", {
            operation: "ssh_error_cleanup",
            hostId: a.id,
            error: err.message,
          });

          if (
            err.message.includes("authentication") ||
            err.message.includes("Authentication")
          ) {
            c.authLogger.error("SSH authentication failed", err, {
              operation: "terminal_ssh_auth_failed",
              sessionId: c.sessionId,
              userId: c.userId,
              hostId: a.id,
              authType: a.resolvedCredentials.authType,
            });
            a.sendLog("auth", "error", `Authentication failed: ${err.message}`);
          } else {
            a.sendLog("error", "error", `Connection failed: ${err.message}`);
          }

          let errorMessage = "SSH error: " + err.message;
          if (err.message.includes("No matching key exchange algorithm")) {
            errorMessage =
              "SSH error: No compatible key exchange algorithm found. This may be due to an older SSH server or network device.";
          } else if (err.message.includes("No matching cipher")) {
            errorMessage =
              "SSH error: No compatible cipher found. This may be due to an older SSH server or network device.";
          } else if (err.message.includes("No matching MAC")) {
            errorMessage =
              "SSH error: No compatible MAC algorithm found. This may be due to an older SSH server or network device.";
          } else if (
            err.message.includes("ENOTFOUND") ||
            err.message.includes("ENOENT")
          ) {
            errorMessage =
              "SSH error: Could not resolve hostname or connect to server.";
          } else if (err.message.includes("ECONNREFUSED")) {
            errorMessage =
              "SSH error: Connection refused. The server may not be running or the port may be incorrect.";
          } else if (err.message.includes("ENETUNREACH")) {
            const isIPv6 = a.ip && a.ip.includes(":");
            errorMessage = isIPv6
              ? "SSH error: Network unreachable. IPv6 may not be available in this environment. If running in Docker, enable IPv6 in the Docker daemon and network configuration."
              : "SSH error: Network unreachable. Check your network configuration and routing.";
          } else if (err.message.includes("ETIMEDOUT")) {
            errorMessage =
              "SSH error: Connection timed out. Check your network connection and server availability.";
          } else if (
            err.message.includes("ECONNRESET") ||
            err.message.includes("EPIPE")
          ) {
            errorMessage =
              "SSH error: Connection was reset. This may be due to network issues or server timeout.";
          } else if (
            err.message.includes("authentication failed") ||
            err.message.includes("Permission denied")
          ) {
            errorMessage =
              "SSH error: Authentication failed. Please check your username and password/key.";
          }

          c.ws.send(JSON.stringify({ type: "error", message: errorMessage }));
          if (c.currentSessionId) {
            c.sessionManager.destroySession(c.currentSessionId);
            c.currentSessionId = null;
          }
          cleanupAuthState(a.connectionTimeout);
        }),
      );

      c.sshConn.on(
        "close",
        c.bind(() => {
          // The +password retry ends the socket before reconnecting; that close is
          // part of the retry, not a disconnect.
          if (a.isAuthRetrying) {
            return;
          }

          a.clearOnlineStatus?.();
          a.clearOnlineStatus = null;

          clearTimeout(a.connectionTimeout);
          c.sshLogger.info("SSH connection closed", {
            operation: "terminal_ssh_disconnected",
            sessionId: c.sessionId,
            userId: c.userId,
            hostId: a.id,
          });

          if (c.isDuplicateConnDiscarded) {
            cleanupAuthState(a.connectionTimeout);
            return;
          }

          if (c.isAwaitingAuthCredentials) {
            if (c.currentSessionId) {
              c.sessionManager.destroySession(c.currentSessionId);
              c.currentSessionId = null;
            }
            cleanupAuthState(a.connectionTimeout);
            return;
          }

          if (c.isShellInitializing || (c.isConnected && !c.sshStream)) {
            c.sshLogger.warn(
              "SSH connection closed during shell initialization",
              {
                operation: "ssh_close_during_init",
                hostId: a.id,
                ip: a.ip,
                port: a.port,
                username: a.username,
                isShellInitializing: c.isShellInitializing,
                hasStream: !!c.sshStream,
              },
            );
            if (c.ws.readyState === WebSocket.OPEN) {
              c.ws.send(
                JSON.stringify({
                  type: "error",
                  message:
                    "Connection closed during shell initialization. The server may have rejected the shell request.",
                }),
              );
            }
          } else {
            if (c.ws.readyState === WebSocket.OPEN) {
              c.ws.send(
                JSON.stringify({
                  type: "disconnected",
                  message: "Connection closed",
                }),
              );
            }
          }
          if (c.currentSessionId) {
            c.sessionManager.destroySession(c.currentSessionId);
            c.currentSessionId = null;
          }
          cleanupAuthState(a.connectionTimeout);
        }),
      );

      a.sshAuthManager = new SSHAuthManager({
        ssh: c.ctx.ssh,
        log: c.sshLogger,
        userId: c.userId,
        ws: c.ws,
        hostId: a.id || 0,
        isKeyboardInteractive: c.isKeyboardInteractive,
        keyboardInteractiveFinish: c.keyboardInteractiveFinish,
        totpPromptSent: c.totpPromptSent,
        browserSignInId: c.browserSignInId,
        totpTimeout: c.totpTimeout,
        browserSignInTimeout: c.browserSignInTimeout,
        totpAttempts: 0,
      });

      c.sshConn.on(
        "keyboard-interactive",
        c.bind(
          async (
            name: string,
            instructions: string,
            instructionsLang: string,
            prompts: Array<{ prompt: string; echo: boolean }>,
            finish: (responses: string[]) => void,
          ) => {
            if (a.connectionTimeout) {
              clearTimeout(a.connectionTimeout);
            }

            await a.sshAuthManager.handleKeyboardInteractive(
              name,
              instructions,
              instructionsLang,
              prompts,
              finish,
              a.resolvedCredentials as unknown as Parameters<
                typeof a.sshAuthManager.handleKeyboardInteractive
              >[5],
              // The resolved host carries the plugin host settings that
              // keyboard-interactive handlers read.
              a.connectTarget ?? a.hostConfig,
            );

            c.isKeyboardInteractive =
              a.sshAuthManager.context.isKeyboardInteractive;
            c.keyboardInteractiveFinish =
              a.sshAuthManager.context.keyboardInteractiveFinish;
            c.totpPromptSent = a.sshAuthManager.context.totpPromptSent;
            c.browserSignInId = a.sshAuthManager.context.browserSignInId;
            c.totpTimeout = a.sshAuthManager.context.totpTimeout;
            c.browserSignInTimeout =
              a.sshAuthManager.context.browserSignInTimeout;
          },
        ),
      );

      a.effectiveAuthType =
        a.resolvedCredentials.authType ||
        (a.resolvedCredentials.key
          ? "key"
          : a.resolvedCredentials.password
            ? "password"
            : undefined);
      if (!a.effectiveAuthType) {
        c.sshLogger.error("No valid authentication method provided");
        c.ws.send(
          JSON.stringify({
            type: "error",
            message: "No valid authentication method provided",
          }),
        );
        return;
      }

      a.connectTarget = {
        ...(a.resolvedHostData ?? {}),
        id: a.serverHostId ?? a.id,
        ip: a.ip,
        port: a.port,
        username: a.username,
        userId: a.hostConfig.userId,
        authType: a.effectiveAuthType,
        password: a.resolvedCredentials.password,
        key: a.resolvedCredentials.key,
        keyPassword: a.resolvedCredentials.keyPassword,
        keyType: a.resolvedCredentials.keyType,
        certPublicKey: a.resolvedCredentials.certPublicKey,
        // An unsaved host's credential is read by core on the server.
        ...(a.resolvedHostData || !a.credentialId
          ? {}
          : { credentialId: a.credentialId }),
        forceKeyboardInteractive: a.hostConfig.forceKeyboardInteractive,
        sshOptions: a.hostConfig.sshOptions,
        jumpHosts: a.hostConfig.jumpHosts,
        useSocks5: a.hostConfig.useSocks5,
        socks5Host: a.hostConfig.socks5Host,
        socks5Port: a.hostConfig.socks5Port,
        socks5Username: a.hostConfig.socks5Username,
        socks5Password: a.hostConfig.socks5Password,
        socks5ProxyChain: a.hostConfig.socks5ProxyChain,
        portKnockSequence: a.hostConfig.portKnockSequence,
      } as PluginSshHost;

      a.built = await c.ctx.ssh.prepare(a.connectTarget, {
        purpose: "terminal",
        profile: "terminal",
        client: c.sshConn,
        serverHostId: a.serverHostId ?? undefined,
        hostKeySocket: c.ws,
        interactive: true,
        log: (level, message) => a.sendLog("auth", level, message),
      });
      a.connectConfig = a.built.config;
      // DNS was resolved above, and skipped when jump hosts do it instead.
      a.connectConfig.host = a.connectHost;
      a.prepared = a.built;

      if (a.built.outcome.status !== "ready") {
        const outcome = a.built.outcome;
        if (outcome.status === "interaction-required") {
          c.ws.send(
            JSON.stringify({
              type: `${outcome.interaction}_auth_required`,
              hostId: a.id,
            }),
          );
          return;
        }
        if (
          outcome.status === "error" &&
          outcome.code === "passphrase-required"
        ) {
          a.sendLog(
            "auth",
            "error",
            "SSH key is encrypted but no passphrase was provided",
          );
          c.isAwaitingAuthCredentials = true;
          cleanupAuthState(a.connectionTimeout);
          c.ws.send(
            JSON.stringify({
              type: "passphrase_required",
              message: outcome.message,
            }),
          );
          return;
        }
        // A host set to password or key with nothing saved: ask for it.
        if (
          outcome.status === "error" &&
          outcome.code === "missing-secret" &&
          (a.effectiveAuthType === "password" || a.effectiveAuthType === "key")
        ) {
          a.sendLog("auth", "error", outcome.message);
          c.isAwaitingAuthCredentials = true;
          cleanupAuthState(a.connectionTimeout);
          c.ws.send(
            JSON.stringify({
              type: "auth_method_not_available",
              reason: "missing_secret",
              message: outcome.message,
            }),
          );
          return;
        }
        // Termix 26.11.1+ connect policy. Cast since older SDK types lack it.
        const access = outcome as {
          code?: string;
          requestTab?: string;
          requestKind?: string;
        };
        if (
          outcome.status === "error" &&
          (access.code === "access-required" || access.code === "access-denied")
        ) {
          a.sendLog("auth", "error", outcome.message);
          cleanupAuthState(a.connectionTimeout);
          c.ws.send(
            JSON.stringify({
              type: "access_required",
              code: access.code,
              message: outcome.message,
              requestTab: access.requestTab ?? null,
              requestKind: access.requestKind ?? null,
              hostId: a.id,
            }),
          );
          return;
        }
        c.sshLogger.error("SSH auth could not be prepared", {
          operation: "terminal_auth_prepare",
          hostId: a.id,
          authType: a.effectiveAuthType,
          error: outcome.message,
        });
        a.sendLog("auth", "error", outcome.message);
        c.ws.send(JSON.stringify({ type: "error", message: outcome.message }));
        return;
      }

      if (a.hostConfig.sshOptions?.agentForwarding) {
        if (a.connectConfig.privateKey) {
          try {
            const parsed = ssh2Utils.parseKey(
              a.connectConfig.privateKey as Buffer,
              a.connectConfig.passphrase as string | undefined,
            );
            if (parsed && !(parsed instanceof Error)) {
              a.connectConfig.agent = new MemoryAgent(parsed);
              a.connectConfig.agentForward = true;
              a.sendLog("auth", "info", "SSH agent forwarding enabled");
            }
          } catch {
            c.sshLogger.warn("Failed to set up agent forwarding", {
              operation: "agent_forward_setup",
              hostId: a.id,
            });
          }
        } else if (a.connectConfig.agent) {
          a.connectConfig.agentForward = true;
          a.sendLog(
            "auth",
            "info",
            "SSH agent forwarding enabled (external agent)",
          );
        }
      }

      a.proxyChain = Array.isArray(a.connectTarget.socks5ProxyChain)
        ? a.connectTarget.socks5ProxyChain
        : [];
      a.viaProxy =
        !!a.connectTarget.useSocks5 &&
        (!!a.connectTarget.socks5Host || a.proxyChain.length > 0);

      // A jump host asking for TOTP or input uses the same messages as the
      // target host, answered through totp_response / password_response.
      a.jumpHostPrompt = {
        ask: (request) =>
          new Promise((resolve) => {
            if (
              (request.kind !== "totp" && request.kind !== "input") ||
              c.ws.readyState !== WebSocket.OPEN
            ) {
              resolve(null);
              return;
            }
            if (c.totpTimeout) clearTimeout(c.totpTimeout);
            c.totpTimeout = setTimeout(() => {
              c.keyboardInteractiveFinish = null;
              c.totpPromptSent = false;
              resolve(null);
            }, 180000);
            c.keyboardInteractiveFinish = (answers) =>
              resolve((answers[0] ?? "").trim());
            if (request.kind === "totp") {
              c.totpPromptSent = true;
              a.sendLog("auth", "info", "Jump host TOTP verification required");
              c.ws.send(
                JSON.stringify(
                  request.retry
                    ? { type: "totp_retry" }
                    : { type: "totp_required", prompt: request.prompt },
                ),
              );
            } else {
              c.ws.send(
                JSON.stringify({
                  type: "password_required",
                  prompt: request.prompt,
                  echo: request.echo,
                  isPush: request.isPush,
                }),
              );
            }
          }),
      };

      try {
        if (
          a.cloudflareTunnelEnabled &&
          c.deps.cloudflareClaims?.(a.connectTarget.id)
        ) {
          a.sendLog(
            "handshake",
            "info",
            "Connecting through the host's Cloudflare Zero Trust Tunnel",
          );
        } else if (a.cloudflareTunnelEnabled) {
          const cfEndpoint = normalizeCloudflareEndpoint(
            a.cfTunnelHostname || a.ip,
            a.cfTunnelPort || 443,
          );
          a.sendLog(
            "handshake",
            "info",
            `Connecting to Cloudflare Zero Trust Tunnel for ${cfEndpoint.hostname}:${cfEndpoint.port}`,
          );
          const cfStream = await createCloudflareTunnelStream({
            hostname: cfEndpoint.hostname,
            port: cfEndpoint.port,
            clientId: a.cfTunnelClientId,
            clientSecret: a.cfTunnelClientSecret,
            log: (level, message) => a.sendLog("handshake", level, message),
          });
          a.connectConfig.sock = cfStream;
        }

        a.transport = await c.ctx.ssh.openTransport(
          a.connectTarget,
          a.connectConfig,
          {
            // Resolved above, or deliberately left to the jump host.
            resolveDns: false,
            log: (level, message) => a.sendLog("handshake", level, message),
            prompt: a.jumpHostPrompt,
          },
        );
      } catch (error) {
        c.sshLogger.error("SSH transport failed", error, {
          operation: "ssh_transport",
          hostId: a.id,
          ip: a.ip,
          port: a.port,
          cloudflareTunnel: a.cloudflareTunnelEnabled,
        });
        c.ws.send(
          JSON.stringify({
            type: "error",
            message:
              error instanceof Error && error.name === "JumpHostChainError"
                ? `Failed to connect through jump hosts: ${error.message}`
                : getErrorMessage(error),
          }),
        );
        if (c.currentSessionId) {
          c.sessionManager.destroySession(c.currentSessionId);
          c.currentSessionId = null;
        }
        cleanupAuthState(a.connectionTimeout);
        return;
      }
      // Core may have opened a stream that ssh2 never gets. Close it and
      // ignore its late error, or the error would crash the process.
      a.dropTransport = () => {
        const sock = a.connectConfig.sock as
          | {
              on?: (event: "error", listener: () => void) => unknown;
              destroy?: () => void;
            }
          | undefined;
        sock?.on?.("error", () => {});
        sock?.destroy?.();
        (a.transport.jumpClient as SSHClientType | null)?.end();
      };
      if (a.dnsFailure && a.transport.via === "direct") {
        const error = a.dnsFailure;
        a.dropTransport();
        c.sshLogger.error("SSH hostname resolution failed", error, {
          operation: "terminal_dns_resolve",
          hostId: a.id,
          ip: a.ip,
          port: a.port,
          transient: isRetriableDnsError(error),
        });
        a.sendLog(
          "dns",
          "error",
          `DNS resolution failed for ${a.ip}: ${getErrorMessage(error)}`,
        );
        c.ws.send(
          JSON.stringify({
            type: "error",
            message: isRetriableDnsError(error)
              ? "SSH error: DNS lookup temporarily failed. Check the Docker/container DNS configuration or try again."
              : "SSH error: Could not resolve hostname from the Termix server container.",
          }),
        );
        if (c.currentSessionId) {
          c.sessionManager.destroySession(c.currentSessionId);
          c.currentSessionId = null;
        }
        cleanupAuthState(a.connectionTimeout);
        return;
      }
      if (c.ws.readyState !== WebSocket.OPEN) {
        a.dropTransport();
        clearTimeout(a.connectionTimeout);
        return;
      }
      c.lastJumpClient = a.transport.jumpClient as SSHClientType | null;

      a.viaType = a.cloudflareTunnelEnabled
        ? "cloudflare_tunnel"
        : a.transport.via;

      a.sendLog(
        "handshake",
        "info",
        a.cloudflareTunnelEnabled
          ? "Starting SSH session over Cloudflare Tunnel"
          : a.transport.via === "jump"
            ? "Starting SSH session through jump host" +
              (a.viaProxy ? " (via proxy)" : "")
            : a.transport.via === "proxy"
              ? "Starting SSH session (via proxy)"
              : "Starting SSH session",
      );
      a.sendLog("auth", "info", `Authenticating as ${a.username}`);
      c.sshLogger.info("Initiating SSH connection", {
        operation: "terminal_ssh_connect_attempt",
        sessionId: c.sessionId,
        userId: c.userId,
        hostId: a.id,
        ip: a.ip,
        port: a.port,
        username: a.username,
        authType: a.resolvedCredentials.authType,
        via: a.viaType,
      });
      c.sshConn.connect(a.connectConfig);
    }

    function handleResize(data: ResizeData) {
      const cols = toTerminalDimension(data?.cols);
      const rows = toTerminalDimension(data?.rows);
      if (!cols || !rows) return;

      const resizeStream =
        c.sessionManager.getSession(c.currentSessionId)?.sshStream ??
        c.sshStream;
      if (resizeStream && resizeStream.setWindow) {
        resizeStream.setWindow(rows, cols, rows, cols);
        const session = c.sessionManager.getSession(c.currentSessionId);
        if (session) {
          c.sessionManager.resizeSession(session.id, cols, rows);
        }
      }
    }

    function cleanupAuthState(timeoutId?: NodeJS.Timeout) {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }

      if (c.totpTimeout) {
        clearTimeout(c.totpTimeout);
        c.totpTimeout = null;
      }

      if (c.browserSignInTimeout) {
        clearTimeout(c.browserSignInTimeout);
        c.browserSignInTimeout = null;
      }

      c.sshStream = null;
      c.sshConn = null;
      c.lastJumpClient = null;

      resetConnectionState();
      c.isCleaningUp = false;
      c.isAwaitingAuthCredentials = false;
    }

    // Note: PTY-level keepalive (writing \x00 to the stream) was removed.
    // It was causing ^@ characters to appear in terminals with echoctl enabled.
    // SSH-level keepalive is configured via connectConfig (keepaliveInterval,
    // keepaliveCountMax, tcpKeepAlive), which handles connection health monitoring
    // without producing visible output on the terminal.
  }

  return { handleConnection, closeAll };
}
