import { StringDecoder } from "string_decoder";
import { ZmodemGate } from "./zmodem.js";
import { type ClientChannel } from "ssh2";
import { getErrorMessage } from "../../utils/error-message.js";
import { failAttempt, isCurrent } from "./connection-state.js";
import { runShellStartup } from "./shell-startup.js";
import { handleResize } from "./socket-io.js";
import { ShellSetup, type SetupResult } from "./shell-setup.js";
import type { TerminalSession } from "./session-types.js";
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
  clearTimeout(a.shellTimeout);
  if (!isCurrent(c, a)) {
    stream?.end();
    return;
  }
  if (err) {
    c.sshLogger.error("Shell error", err, {
      operation: "ssh_shell",
      hostId: a.id,
      ip: a.ip,
      port: a.port,
      username: a.username,
    });
    failAttempt(c, a, {
      type: "error",
      message: "Shell error: " + err.message,
    });
    return;
  }
  const session = c.sessionManager.getSession(a.boundSessionId);
  if (!session) {
    failAttempt(c, a, {
      type: "error",
      message: "SSH connection was closed before terminal could be created",
    });
    return;
  }

  // From here on the session owns the connection, and outlives this socket.
  c.attempt = null;
  a.shellStream = stream;
  // Keys go out at once, like OpenSSH does for a terminal.
  a.conn.setNoDelay(true);
  c.sshLogger.success("Terminal shell channel opened", {
    operation: "terminal_shell_opened",
    sessionId: session.id,
    userId: c.userId,
    hostId: a.id,
    termType: "xterm-256color",
  });
  c.sessionManager.setSSHState(session.id, a.conn, stream, a.jumpClient);
  c.sessionManager.attachWs(
    session.id,
    c.userId,
    c.ws,
    a.hostConfig.instanceId,
  );
  // The window may have changed size since the shell was asked for.
  handleResize(c, a.connectData);
  c.ws.send(JSON.stringify({ type: "sessionCreated", sessionId: session.id }));

  const show = (text: string) => {
    if (!text) return;
    c.sessionManager.bufferOutput(session.id, text);
    c.sessionManager.broadcast(session.id, { type: "data", data: text });
  };
  const setup = setUpShell(c, a, session, stream, show);
  passOutput(c, a, session, stream, show);
  if (setup) void setup.then(c.bind(() => runShellStartup(c, a, session)));
  else void runShellStartup(c, a, session);

  // Only a brand new shell runs the post connect setup. A
  // reattach or a joined share must not type it again.
  c.ws.send(
    JSON.stringify({
      type: "connected",
      message: "SSH connected",
      newSession: true,
    }),
  );
  if (a.id && c.userId) reportActivity(c, a);
}

/** Sends what the shell prints to whoever has the session open. */
function passOutput(
  c: TerminalConnection,
  a: ConnectAttempt,
  session: TerminalSession,
  stream: ClientChannel,
  show: (text: string) => void,
): void {
  const { sessionManager } = c;
  // A packet can end in the middle of a character, so the decoder keeps the
  // rest for the next one.
  const decoder = new StringDecoder("utf-8");
  const zmodem = new ZmodemGate();
  zmodem.enable(a.connectData.zmodem === true);
  c.zmodemGates.set(session.id, zmodem);

  stream.on("data", (chunk: Buffer) => {
    if (!sessionManager.getSession(session.id)) return;
    const parts = zmodem.split(chunk);
    if (parts.text) {
      const text = decoder.write(parts.text);
      show(session.shellSetup?.output(text) ?? text);
    }
    if (parts.binary) {
      // Only the owner's tab runs the transfer, and it never goes
      // into the replay buffer or a recording.
      sessionManager.broadcast(
        session.id,
        { type: "zdata", data: parts.binary.toString("base64") },
        (participant) => participant.isOwner,
      );
    }
    sessionManager.applyBackpressure(session.id, stream);
  });

  stream.on("close", (code: number | null) => {
    c.zmodemGates.delete(session.id);
    session.shellSetup?.close();
    sessionManager.broadcast(
      session.id,
      code != null
        ? { type: "session_ended", code }
        : { type: "disconnected", message: "Connection lost", graceful: true },
    );
    sessionManager.destroySession(session.id);
    if (c.currentSessionId === session.id) {
      c.currentSessionId = null;
      a.shellEndedHere = true;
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
    sessionManager.broadcast(session.id, {
      type: "error",
      message: "SSH stream error: " + err.message,
    });
  });
}

export function loginName(a: ConnectAttempt): string {
  return `${a.username}@${a.ip}:${a.port}`;
}

/** The host's name for its owner, the login for anyone else. */
export function hostLabel(c: TerminalConnection, a: ConnectAttempt): string {
  const host = a.resolvedHostData;
  return host?.userId === c.userId && host?.name
    ? String(host.name)
    : loginName(a);
}

function reportActivity(c: TerminalConnection, a: ConnectAttempt): void {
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
      await c.ctx.hosts.recordActivity(a.id, "terminal", hostLabel(c, a));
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

/**
 * Types the hook at the first prompt, or waits for the one PowerShell started
 * with. Resolves once the shell is free, or is null with nothing to set up.
 */
function setUpShell(
  c: TerminalConnection,
  a: ConnectAttempt,
  session: TerminalSession,
  stream: ClientChannel,
  show: (text: string) => void,
): Promise<void> | null {
  const shell = a.probedShell?.shell;
  if (!shell) return null;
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
