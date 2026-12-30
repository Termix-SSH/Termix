import { type ClientChannel, type PseudoTtyOptions } from "ssh2";
import { getErrorMessage } from "../../utils/error-message.js";
import {
  REQUIRED_CODE,
  REQUIRED_MESSAGE,
} from "../session-recording/policy.js";
import { bridgeX11 } from "../shared/x11.js";
import { endAttempt, failAttempt, isCurrent } from "./connection-state.js";
import type {
  ConnectAttempt,
  TerminalConnection,
} from "./terminal-connection.js";
import {
  hostLabel,
  loginName,
  logShellSetup,
  onShellOpened,
} from "./connect-shell.js";
import { powershellArgs, probeShell, type ProbedShell } from "./shell-hooks.js";
import { attachToSession } from "./socket-session.js";
import type { TerminalSession } from "./session-types.js";
import { learnMacAddress } from "../wake-on-lan/index.js";

/** Late enough to stay out of the way of the shell starting. */
const LEARN_MAC_MS = 5_000;
const SHELL_TIMEOUT_MS = 15_000;

export function onConnectionReady(c: TerminalConnection, a: ConnectAttempt) {
  // Given up during the handshake: a shell nobody attaches to would sit
  // detached until the timeout.
  if (!isCurrent(c, a)) {
    a.conn.end();
    return;
  }
  a.loggedIn = true;
  a.isAuthRetrying = false;
  clearTimeout(a.connectionTimeout);
  reportLogin(c, a);

  const session = createSession(c, a);
  // A live session of the same tab: show that one and drop the new login.
  if (session.isConnected) {
    endAttempt(c, a);
    c.sshLogger.info(
      "Reusing existing live session after duplicate connectToHost, closing new SSH conn",
      {
        operation: "terminal_reuse_existing_session",
        sessionId: session.id,
        tabInstanceId: a.hostConfig.instanceId,
        userId: c.userId,
      },
    );
    c.ws.send(
      JSON.stringify({ type: "sessionCreated", sessionId: session.id }),
    );
    attachToSession(c, session.id, {
      tabInstanceId: a.hostConfig.instanceId,
      zmodem: a.connectData.zmodem,
    });
    return;
  }

  a.boundSessionId = session.id;
  c.currentSessionId = session.id;
  c.sshLogger.info("Terminal session created after SSH ready", {
    operation: "terminal_session_created",
    sessionId: session.id,
    userId: c.userId,
    hostId: a.id,
    tabInstanceId: a.hostConfig.instanceId,
    ip: a.ip,
    port: a.port,
  });

  a.shellTimeout = setTimeout(() => {
    c.sshLogger.error("Shell creation timeout - no response from server", {
      operation: "ssh_shell_timeout",
      hostId: a.id,
      ip: a.ip,
      port: a.port,
      username: a.username,
    });
    failAttempt(c, a, {
      type: "error",
      message:
        "Shell creation timeout. The server may not support interactive shells or the connection was interrupted.",
    });
  }, SHELL_TIMEOUT_MS);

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

  if (session.recorder) {
    void session.recorder.decided.then(c.bind(() => openShell(c, a, session)));
  } else {
    openShell(c, a, session);
  }
}

/** Marks the host online and tells the logs, the audit and the client. */
function reportLogin(c: TerminalConnection, a: ConnectAttempt): void {
  if (a.serverHostId != null) {
    a.clearOnlineStatus ??= c.ctx.hosts.trackSession(a.serverHostId);
  }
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
        resourceName: loginName(a),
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
  if (a.prompts.codeAsked) {
    c.authLogger.success("TOTP verification successful for SSH session", {
      operation: "terminal_totp_success",
      userId: c.userId,
      hostId: a.id,
    });
  }
  a.sendLog("handshake", "success", "SSH handshake completed");
  a.sendLog("auth", "success", `Authentication successful for ${a.username}`);
  a.sendLog("connected", "success", "Connection established");
}

function createSession(
  c: TerminalConnection,
  a: ConnectAttempt,
): TerminalSession {
  const id = c.sessionManager.createSession(
    c.userId,
    a.id,
    loginName(a),
    a.connectData.cols,
    a.connectData.rows,
    a.hostConfig.instanceId,
    { hostId: a.serverHostId ?? null, target: hostLabel(c, a) },
  );
  const session = c.sessionManager.getSession(id)!;
  session.hostSyncId ||= a.hostSyncId ?? null;
  session.serverHostId ??= a.serverHostId;
  return session;
}

/** Runs once it is known that the session is, or need not be, recorded. */
function openShell(
  c: TerminalConnection,
  a: ConnectAttempt,
  session: TerminalSession,
): void {
  if (!isCurrent(c, a)) return;
  if (session.refused) {
    failAttempt(c, a, {
      type: "error",
      code: REQUIRED_CODE,
      message: REQUIRED_MESSAGE,
    });
    return;
  }
  // tmux swallows the marks, so a shell that ends up in it is left alone.
  if (a.shellIntegration && !a.autoTmuxEnabled && !a.tmuxAttachSession) {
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
  if (!isCurrent(c, a)) return;
  c.sshLogger.info("Creating shell", {
    operation: "ssh_shell_start",
    hostId: a.id,
    ip: a.ip,
    port: a.port,
    username: a.username,
  });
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
