import { StringDecoder } from "string_decoder";
import { ZmodemGate } from "./zmodem.js";
import { WebSocket } from "ws";
import { type ClientChannel, type PseudoTtyOptions } from "ssh2";
import { getErrorMessage, cdCommandFor } from "./helpers.js";
import { bridgeX11 } from "../shared/x11.js";
import { findTmuxSession, planTmuxAttach } from "./tmux-attach-plan.js";
import { stripTerminalQueries } from "./terminal-queries.js";

import { tmuxHandle } from "./tmux-handle.js";
import { tmuxCreatedAt, tmuxSessionOf } from "./socket-tmux.js";
import { cleanupAuthState } from "./socket-auth.js";

import type {
  ConnectAttempt,
  TerminalConnection,
} from "./terminal-connection.js";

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

  const hostDisplayName = `${a.username}@${a.ip}:${a.port}`;
  const tabInstanceId = a.hostConfig.instanceId;
  // The recordings.writer provider decides per host and user.
  const sessionLoggingEnabled = true;
  c.currentSessionId = c.sessionManager.createSession(
    c.userId,
    a.id,
    hostDisplayName,
    a.connectData.cols,
    a.connectData.rows,
    tabInstanceId,
    sessionLoggingEnabled,
  );
  const createdSession = c.sessionManager.getSession(c.currentSessionId);
  if (createdSession && !createdSession.hostSyncId) {
    createdSession.hostSyncId = a.hostSyncId ?? null;
  }

  // If createSession returned an existing live session (duplicate tabInstanceId),
  // close the newly-established SSH connection and attach this WS to the live session instead.
  const existingSession = c.sessionManager.getSession(c.currentSessionId);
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
    c.sessionManager.attachWs(reusedSessionId, c.userId, c.ws, tabInstanceId);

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

  let shellCallbackReceived = false;
  const shellTimeout = setTimeout(() => {
    if (!shellCallbackReceived && c.isShellInitializing) {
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
      rows: a.connectData.rows,
      cols: a.connectData.cols,
      term: "xterm-256color",
    } as PseudoTtyOptions,
    a.x11Display ? { x11: { single: false, screen: a.x11Display.screen } } : {},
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

      const boundSessionId = c.currentSessionId;
      // A single TCP/SSH packet boundary can split a multi-byte UTF-8
      // character (e.g. the box-drawing glyphs mc/htop use for borders).
      // Buffer.toString("utf-8") on each chunk independently replaces the
      // split bytes with U+FFFD, which shows up as corrupted/inserted
      // characters. StringDecoder carries incomplete trailing bytes over
      // to the next chunk so multi-byte characters decode correctly.
      const decoder = new StringDecoder("utf-8");
      const zmodem = new ZmodemGate();
      zmodem.enable(a.connectData.zmodem === true);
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
                const confirmed = await tmux.waitForSession(shell, newName);
                const created = await tmuxCreatedAt(tmux, shell, confirmed);
                const session = c.sessionManager.getSession(boundSessionId);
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
                const session = c.sessionManager.getSession(boundSessionId);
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
    }),
  );
}
