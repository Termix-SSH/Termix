import { AsyncResource } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { WebSocket, type RawData } from "ws";
import type { PluginWebSocketConnection } from "../../plugins/sdk/backend.js";
import { handleGuestConnection } from "./socket-guest.js";
import { onSocketMessage } from "./socket-messages.js";
import { onSocketClose } from "./socket-session.js";
import type {
  TerminalConnection,
  TerminalShared,
  TerminalSocketDeps,
} from "./terminal-connection.js";
import type { ZmodemGate } from "./zmodem.js";

export type { TerminalSocketDeps } from "./terminal-connection.js";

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

  const shared: TerminalShared = {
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
    const c = { ...shared, connection } as TerminalConnection;
    c.ws = c.connection.socket as WebSocket;
    c.req = c.connection.request as IncomingMessage;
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
      await handleGuestConnection(shared, c.ws, c.connection, {
        shareToken: c.shareToken,
      });
      return;
    }
    c.roomGuestToken = c.urlObj.searchParams.get("roomGuestToken");
    if (c.roomGuestToken) {
      await handleGuestConnection(shared, c.ws, c.connection, {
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
      c.bind(() => onSocketClose(c)),
    );

    c.ws.on(
      "message",
      c.bind((msg: RawData) => onSocketMessage(c, msg)),
    );

    // Note: PTY-level keepalive (writing \x00 to the stream) was removed.
    // It was causing ^@ characters to appear in terminals with echoctl enabled.
    // SSH-level keepalive is configured via connectConfig (keepaliveInterval,
    // keepaliveCountMax, tcpKeepAlive), which handles connection health monitoring
    // without producing visible output on the terminal.
  }

  return { handleConnection, closeAll };
}
