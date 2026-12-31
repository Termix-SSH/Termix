import { stripTerminalQueries } from "./terminal-queries.js";

import { tmuxSessionOf } from "./socket-tmux.js";

import type { TerminalConnection } from "./terminal-connection.js";
import { endAttempt, sessionOf } from "./connection-state.js";
import { handleResize } from "./socket-io.js";

interface AttachOptions {
  tabInstanceId?: string;
  zmodem?: boolean;
  cols?: number;
  rows?: number;
}

/** Shows a running session on this socket. False when it can't be had. */
export function attachToSession(
  c: TerminalConnection,
  sessionId: string,
  options: AttachOptions,
): boolean {
  const session = c.sessionManager.attachWs(
    sessionId,
    c.userId,
    c.ws,
    options.tabInstanceId,
  );
  if (!session) return false;
  c.currentSessionId = sessionId;
  c.zmodemGates.get(sessionId)?.enable(options.zmodem === true);
  const buffered = stripTerminalQueries(c.sessionManager.getBuffer(session));
  if (buffered) {
    c.ws.send(JSON.stringify({ type: "data", data: buffered, replay: true }));
  }
  handleResize(c, options);
  c.ws.send(
    JSON.stringify({
      type: "sessionAttached",
      sessionId,
      tmuxSession: tmuxSessionOf(session),
    }),
  );
  c.ws.send(
    JSON.stringify({ type: "connected", message: "Session reattached" }),
  );
  return true;
}

export function onAttachSession(c: TerminalConnection, data: unknown) {
  const { sessionId, ...options } = data as AttachOptions & {
    sessionId: string;
  };
  // Showing a session ends a connect that was still under way.
  if (c.attempt) endAttempt(c, c.attempt);
  if (attachToSession(c, sessionId, options)) return;
  c.sshLogger.warn("Session attachment failed - will create new connection", {
    operation: "terminal_attach_failed",
    sessionId,
    tabInstanceId: options.tabInstanceId,
    userId: c.userId,
    reason: "session_not_found_or_invalid",
  });
  c.ws.send(JSON.stringify({ type: "sessionExpired", sessionId }));
}

export function onListSessions(c: TerminalConnection) {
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
}

export function onSocketClose(c: TerminalConnection) {
  clearInterval(c.wsPingInterval);
  c.sshLogger.info("Terminal WebSocket disconnected", {
    operation: "terminal_ws_disconnect",
    sessionId: c.currentSessionId,
    userId: c.userId,
  });

  // A connect nobody waits for any more must not leave its login behind.
  if (c.attempt) endAttempt(c, c.attempt);
  const session = sessionOf(c);
  if (!session) return;
  // Only detach if this WS is still the owner's attached socket, or
  // no owner is currently attached. If a refresh reconnected and
  // reattached a new WS before this close event fired, we must not
  // clobber that new attachment.
  const owner = c.sessionManager.getOwnerParticipant(session);
  if (!owner || owner.ws === c.ws) c.sessionManager.detachWs(session.id);
}
