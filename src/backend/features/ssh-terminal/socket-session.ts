import { toTerminalDimension } from "../shared/socket-messages.js";

import { stripTerminalQueries } from "./terminal-queries.js";

import { tmuxSessionOf } from "./socket-tmux.js";

import type { TerminalConnection } from "./terminal-connection.js";
import { cleanupAuthState } from "./connection-state.js";

export function onAttachSession(c: TerminalConnection, data: unknown) {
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
    c.zmodemGates.get(attachData.sessionId)?.enable(attachData.zmodem === true);
    c.sshStream = session.sshStream;
    c.sshConn = session.sshConn;
    c.isConnecting = false;
    c.isConnected = true;
    const buffered = stripTerminalQueries(c.sessionManager.getBuffer(session));
    if (buffered) {
      c.ws.send(JSON.stringify({ type: "data", data: buffered, replay: true }));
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
      c.sessionManager.resizeSession(session.id, attachCols, attachRows);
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
    c.sshLogger.warn("Session attachment failed - will create new connection", {
      operation: "terminal_attach_failed",
      sessionId: attachData.sessionId,
      tabInstanceId: attachData.tabInstanceId,
      userId: c.userId,
      reason: "session_not_found_or_invalid",
    });
    c.ws.send(
      JSON.stringify({
        type: "sessionExpired",
        sessionId: attachData.sessionId,
      }),
    );
  }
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

export function onDisconnect(c: TerminalConnection) {
  if (c.currentSessionId) {
    c.sessionManager.destroySession(c.currentSessionId);
    c.currentSessionId = null;
  }
  cleanupAuthState(c);
  c.sshConn = null;
  c.sshStream = null;
}

export function onSocketClose(c: TerminalConnection) {
  clearInterval(c.wsPingInterval);
  c.sshLogger.info("Terminal WebSocket disconnected", {
    operation: "terminal_ws_disconnect",
    sessionId: c.sessionId,
    userId: c.userId,
  });

  if (c.currentSessionId) {
    const session = c.sessionManager.getSession(c.currentSessionId);
    if (session?.isConnected) {
      const participant = c.sessionManager.getParticipantForWs(session, c.ws);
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
}
