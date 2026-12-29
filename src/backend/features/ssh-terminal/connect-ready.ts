import { WebSocket } from "ws";
import { type ClientChannel, type PseudoTtyOptions } from "ssh2";
import { getErrorMessage } from "../../utils/error-message.js";
import {
  REQUIRED_CODE,
  REQUIRED_MESSAGE,
} from "../session-recording/policy.js";
import { bridgeX11 } from "../shared/x11.js";
import { stripTerminalQueries } from "./terminal-queries.js";

import { tmuxSessionOf } from "./socket-tmux.js";
import { cleanupAuthState } from "./connection-state.js";

import type {
  ConnectAttempt,
  TerminalConnection,
} from "./terminal-connection.js";
import { logShellSetup, onShellOpened } from "./connect-shell.js";
import { powershellArgs, probeShell, type ProbedShell } from "./shell-hooks.js";
import { learnMacAddress } from "../wake-on-lan/index.js";

/** Late enough to stay out of the way of the shell starting. */
const LEARN_MAC_MS = 5_000;

export function onConnectionReady(c: TerminalConnection, a: ConnectAttempt) {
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
    c.authLogger.success("TOTP verification successful for SSH session", {
      operation: "terminal_totp_success",
      sessionId: c.sessionId,
      userId: c.userId,
      hostId: a.id,
    });
  }
  a.sendLog("handshake", "success", "SSH handshake completed");
  a.sendLog("auth", "success", `Authentication successful for ${a.username}`);
  a.sendLog("connected", "success", "Connection established");

  a.hostDisplayName = `${a.username}@${a.ip}:${a.port}`;
  a.tabInstanceId = a.hostConfig.instanceId;
  c.currentSessionId = c.sessionManager.createSession(
    c.userId,
    a.id,
    a.hostDisplayName,
    a.connectData.cols,
    a.connectData.rows,
    a.tabInstanceId,
    {
      hostId: a.serverHostId ?? null,
      target:
        a.resolvedHostData?.userId === c.userId && a.resolvedHostData?.name
          ? String(a.resolvedHostData.name)
          : a.hostDisplayName,
    },
  );
  a.createdSession = c.sessionManager.getSession(c.currentSessionId);
  if (a.createdSession && !a.createdSession.hostSyncId) {
    a.createdSession.hostSyncId = a.hostSyncId ?? null;
  }

  if (a.createdSession && a.createdSession.serverHostId == null) {
    a.createdSession.serverHostId = a.serverHostId;
  }

  // If createSession returned an existing live session (duplicate tabInstanceId),
  // close the newly-established SSH connection and attach this WS to the live session instead.
  a.existingSession = c.sessionManager.getSession(c.currentSessionId);
  if (
    a.existingSession &&
    a.existingSession.sshStream &&
    !a.existingSession.sshStream.destroyed &&
    a.existingSession.sshConn !== c.sshConn
  ) {
    const reusedSessionId = c.currentSessionId;
    c.sshLogger.info(
      "Reusing existing live session after duplicate connectToHost, closing new SSH conn",
      {
        operation: "terminal_reuse_existing_session",
        sessionId: reusedSessionId,
        tabInstanceId: a.tabInstanceId,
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
    c.sshStream = a.existingSession.sshStream;
    c.sshConn = a.existingSession.sshConn;
    c.isConnecting = false;
    c.isConnected = true;
    c.sessionManager.attachWs(reusedSessionId, c.userId, c.ws, a.tabInstanceId);

    const buffered = stripTerminalQueries(
      c.sessionManager.getBuffer(a.existingSession),
    );
    if (buffered) {
      c.ws.send(JSON.stringify({ type: "data", data: buffered, replay: true }));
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
        tmuxSession: tmuxSessionOf(a.existingSession),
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
    tabInstanceId: a.tabInstanceId,
    ip: a.ip,
    port: a.port,
  });

  a.conn = c.sshConn;

  if (!a.conn || c.isCleaningUp || !c.sshConn) {
    c.sshLogger.warn(
      "SSH connection was cleaned up before shell could be created",
      {
        operation: "ssh_shell",
        hostId: a.id,
        ip: a.ip,
        port: a.port,
        username: a.username,
        isCleaningUp: c.isCleaningUp,
        connNull: !a.conn,
        sshConnNull: !c.sshConn,
      },
    );
    c.ws.send(
      JSON.stringify({
        type: "error",
        message: "SSH connection was closed before terminal could be created",
      }),
    );
    if (c.currentSessionId) {
      c.sessionManager.destroySession(c.currentSessionId);
      c.currentSessionId = null;
    }
    cleanupAuthState(c, a.connectionTimeout);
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
    cleanupAuthState(c, a.connectionTimeout);
    return;
  }

  c.sshLogger.info("Creating shell", {
    operation: "ssh_shell_start",
    hostId: a.id,
    ip: a.ip,
    port: a.port,
    username: a.username,
  });

  a.shellCallbackReceived = false;
  a.shellTimeout = setTimeout(() => {
    if (!a.shellCallbackReceived && c.isShellInitializing) {
      c.sshLogger.error("Shell creation timeout - no response from server", {
        operation: "ssh_shell_timeout",
        hostId: a.id,
        ip: a.ip,
        port: a.port,
        username: a.username,
      });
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
      cleanupAuthState(c, a.connectionTimeout);
    }
  }, 15000);

  if (a.x11Display) {
    const stopX11 = bridgeX11(a.conn as never, a.x11Display, (error) =>
      c.sshLogger.warn("X11 channel could not reach the X server", {
        operation: "ssh_x11",
        hostId: a.id,
        error: getErrorMessage(error),
      }),
    );
    a.conn.once("close", stopX11);
  }

  if (a.serverHostId != null) {
    const { conn, serverHostId } = a;
    const timer = setTimeout(
      c.bind(() => void learnMacAddress(serverHostId, conn as never)),
      LEARN_MAC_MS,
    );
    timer.unref?.();
    conn.once("close", () => clearTimeout(timer));
  }

  const recorder = a.createdSession?.recorder;
  if (recorder) {
    void recorder.decided.then(c.bind(() => openShell(c, a)));
  } else {
    openShell(c, a);
  }
}

/** Runs once it is known that the session is, or need not be, recorded. */
function openShell(c: TerminalConnection, a: ConnectAttempt): void {
  if (a.createdSession?.refused) {
    clearTimeout(a.shellTimeout);
    c.isShellInitializing = false;
    c.currentSessionId = null;
    c.ws.send(
      JSON.stringify({
        type: "error",
        code: REQUIRED_CODE,
        message: REQUIRED_MESSAGE,
      }),
    );
    a.conn?.end();
    cleanupAuthState(c, a.connectionTimeout);
    return;
  }
  // tmux swallows the marks, so a shell that ends up in it is left alone.
  if (
    a.conn &&
    a.shellIntegration &&
    !a.autoTmuxEnabled &&
    !a.tmuxAttachSession
  ) {
    void probeShell(a.conn).then(
      c.bind((probed: ProbedShell | null) => {
        a.probedShell = probed;
        if (!probed) logShellSetup(c, a, "unknown-shell");
        startShell(c, a);
      }),
    );
    return;
  }
  startShell(c, a);
}

/** Opens the shell, unless the connection closed meanwhile. */
function startShell(c: TerminalConnection, a: ConnectAttempt): void {
  if (!a.conn || !c.sshConn) return;
  const pty = {
    rows: a.connectData.rows,
    cols: a.connectData.cols,
    term: "xterm-256color",
  } as PseudoTtyOptions;
  const x11 = a.x11Display
    ? { x11: { single: false, screen: a.x11Display.screen } }
    : {};
  const opened = c.bind((err: Error | undefined, stream: ClientChannel) =>
    onShellOpened(c, a, err, stream),
  );
  const program = a.probedShell?.program;
  if (program) {
    // PowerShell takes the hook as an argument, so nothing is typed.
    const command = [program, ...powershellArgs(program)].join(" ");
    a.conn.exec(command, { pty, ...x11 }, opened);
    return;
  }
  a.conn.shell(pty, x11, opened);
}
