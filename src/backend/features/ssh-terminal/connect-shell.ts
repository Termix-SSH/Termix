import { StringDecoder } from "string_decoder";
import { ZmodemGate } from "./zmodem.js";
import { type ClientChannel } from "ssh2";
import { cdCommandFor } from "./helpers.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { findTmuxSession, planTmuxAttach } from "./tmux-attach-plan.js";
import { tmuxHandle } from "./tmux-handle.js";
import { tmuxCreatedAt } from "./socket-tmux.js";
import { cleanupAuthState } from "./socket-auth.js";
import { ShellSetup, type SetupResult } from "./shell-setup.js";
import type {
  ConnectAttempt,
  TerminalConnection,
} from "./terminal-connection.js";

export function onShellOpened(
  c: TerminalConnection,
  a: ConnectAttempt,
  err: Error | undefined,
  stream: ClientChannel,
) {
  a.shellStream = stream;
  a.shellCallbackReceived = true;
  clearTimeout(a.shellTimeout);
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
    cleanupAuthState(c, a.connectionTimeout);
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

  a.boundSessionId = c.currentSessionId;
  // A single TCP/SSH packet boundary can split a multi-byte UTF-8
  // character (e.g. the box-drawing glyphs mc/htop use for borders).
  // Buffer.toString("utf-8") on each chunk independently replaces the
  // split bytes with U+FFFD, which shows up as corrupted/inserted
  // characters. StringDecoder carries incomplete trailing bytes over
  // to the next chunk so multi-byte characters decode correctly.
  a.decoder = new StringDecoder("utf-8");
  a.zmodem = new ZmodemGate();
  a.zmodem.enable(a.connectData.zmodem === true);
  if (a.boundSessionId) c.zmodemGates.set(a.boundSessionId, a.zmodem);

  stream.on("data", (chunk: Buffer) => {
    const parts = a.zmodem.split(chunk);
    if (parts.text) a.sendText(parts.text);
    if (parts.binary) {
      // Only the owner's tab runs the transfer, and it never goes
      // into the replay buffer or a recording.
      c.sessionManager.broadcast(
        a.boundSessionId!,
        { type: "zdata", data: parts.binary.toString("base64") },
        (participant) => participant.isOwner,
      );
      c.sessionManager.applyBackpressure(a.boundSessionId!, stream);
    }
  });

  const show = (text: string) => {
    if (!text || !a.boundSessionId) return;
    c.sessionManager.bufferOutput(a.boundSessionId, text);
    c.sessionManager.broadcast(a.boundSessionId, { type: "data", data: text });
  };
  const setup = setUpShell(c, a, stream, show);

  a.sendText = (data: Buffer) => {
    try {
      const utf8String = a.decoder.write(data);

      if (!utf8String) return;

      const session = c.sessionManager.getSession(a.boundSessionId);
      if (session) {
        show(session.shellSetup?.output(utf8String) ?? utf8String);
        c.sessionManager.applyBackpressure(a.boundSessionId!, stream);
      }
    } catch (error) {
      c.sshLogger.error("Error encoding terminal data", error, {
        operation: "terminal_data_encoding",
        hostId: a.id,
        dataLength: data.length,
      });
      if (c.sessionManager.getSession(a.boundSessionId)) {
        show(data.toString("latin1"));
      }
    }
  };

  stream.on("close", (code: number | null) => {
    if (a.boundSessionId) c.zmodemGates.delete(a.boundSessionId);
    const session = c.sessionManager.getSession(a.boundSessionId);
    session?.shellSetup?.close();
    if (session) {
      if (code != null) {
        c.sessionManager.broadcast(a.boundSessionId!, {
          type: "session_ended",
          code,
        });
      } else {
        c.sessionManager.broadcast(a.boundSessionId!, {
          type: "disconnected",
          message: "Connection lost",
          graceful: true,
        });
      }
    }
    if (a.boundSessionId) {
      c.sessionManager.destroySession(a.boundSessionId);
      if (c.currentSessionId === a.boundSessionId) {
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
    const session = c.sessionManager.getSession(a.boundSessionId);
    if (session) {
      c.sessionManager.broadcast(a.boundSessionId!, {
        type: "error",
        message: "SSH stream error: " + err.message,
      });
    }
  });

  a.autoTmux = a.autoTmuxEnabled;

  // Helper to run initialPath/executeCommand after the shell
  // (or tmux session) is ready
  a.runPostShellCommands = (delay: number) => {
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
  if (setup) void setup.then(c.bind(() => runShellStartup(c, a)));
  else void runShellStartup(c, a);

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
        await c.ctx.hosts.recordActivity(a.id, "terminal", hostName);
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
}

/**
 * Types the hook at the first prompt. Resolves once the shell is free, or is
 * null when there is nothing to set up.
 */
function setUpShell(
  c: TerminalConnection,
  a: ConnectAttempt,
  stream: ClientChannel,
  show: (text: string) => void,
): Promise<void> | null {
  const session = c.sessionManager.getSession(a.boundSessionId);
  const shell = a.probedShell?.shell;
  if (!session || !shell) return null;
  if (shell === "powershell") {
    logShellSetup(c, a, "ready");
    return null;
  }
  return new Promise((resolve) => {
    session.shellSetup = new ShellSetup({
      shell,
      write: (data) => stream.write(data),
      show,
      onDone: (result) => {
        session.shellSetup = null;
        logShellSetup(c, a, result);
        if (result !== "closed") resolve();
      },
    });
  });
}

export function logShellSetup(
  c: TerminalConnection,
  a: ConnectAttempt,
  result: SetupResult | "unknown-shell",
): void {
  c.sshLogger.info(`Shell integration: ${result}`, {
    operation: "shell_integration",
    hostId: a.id,
    shell: a.probedShell?.shell,
  });
}

export async function runShellStartup(
  c: TerminalConnection,
  a: ConnectAttempt,
) {
  const tmux =
    (a.tmuxAttachSession || a.autoTmux) && a.conn
      ? await c.deps.getTmux().catch(() => null)
      : null;
  const shell = tmuxHandle(a.conn, a.shellStream);
  if (a.tmuxAttachSession && a.conn && tmux) {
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
      const session = c.sessionManager.getSession(a.boundSessionId);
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
  } else if (a.autoTmux && a.conn && tmux) {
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
          : planTmuxAttach(detection.sessions, a.autoTmuxAskWhenOne);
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
          a.runPostShellCommands(0);
        } else if (plan === "create") {
          const newName = `termix-${a.id}-${Date.now().toString(36).slice(-4)}`;
          void tmux
            .attachOrCreate(shell, undefined, newName, a.serverHostId ?? a.id)
            .catch(() => {});
          const confirmed = await tmux.waitForSession(shell, newName);
          const created = await tmuxCreatedAt(tmux, shell, confirmed);
          const session = c.sessionManager.getSession(a.boundSessionId);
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
          a.runPostShellCommands(0);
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
          const session = c.sessionManager.getSession(a.boundSessionId);
          if (session) {
            session.tmuxSessionName = sessionName;
            session.tmuxSessionCreated = target.created ?? null;
          }
          c.sshLogger.info(
            previous
              ? "Reattached to the tab's tmux session"
              : "Auto-attached to the only tmux session",
            {
              operation: previous ? "tmux_reattach" : "tmux_auto_attach",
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
        a.runPostShellCommands(0);
      }
    })();
  } else {
    // No tmux -- run commands directly as before
    a.runPostShellCommands(0);
  }
}
