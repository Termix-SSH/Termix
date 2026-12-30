import { cdCommandFor } from "./helpers.js";
import type { TmuxSessionsV1 } from "./services.js";
import type { TerminalSession } from "./session-types.js";
import { tmuxCreatedAt } from "./socket-tmux.js";
import { findTmuxSession, planTmuxAttach } from "./tmux-attach-plan.js";
import { tmuxHandle } from "./tmux-handle.js";
import type {
  ConnectAttempt,
  TerminalConnection,
} from "./terminal-connection.js";

/** Long enough for the shell to be in the folder. */
const COMMAND_AFTER_CD_MS = 300;

/** What a new shell does first: attach to tmux, or go to a folder and run something. */
export async function runShellStartup(
  c: TerminalConnection,
  a: ConnectAttempt,
  session: TerminalSession,
): Promise<void> {
  const tmux =
    a.tmuxAttachSession || a.autoTmuxEnabled
      ? await c.deps.getTmux().catch(() => null)
      : null;
  if (!tmux) {
    runFirstCommands(a);
    return;
  }
  if (a.tmuxAttachSession) {
    // The tmux monitor opens a session it knows to exist.
    attach(c, a, session, tmux, a.tmuxAttachSession);
    return;
  }
  try {
    await autoTmux(c, a, session, tmux);
  } catch (error) {
    c.sshLogger.error("tmux detection failed", error, {
      operation: "tmux_detection_error",
      hostId: a.id,
    });
    runFirstCommands(a);
  }
}

function runFirstCommands(a: ConnectAttempt): void {
  const type = (text: string) => {
    if (a.shellStream?.writable !== false) a.shellStream?.write(text);
  };
  setTimeout(() => {
    const cd = a.initialPath && cdCommandFor(a.initialPath);
    if (cd) type(cd);
    if (a.executeCommand?.trim()) {
      setTimeout(() => type(`${a.executeCommand}\r`), COMMAND_AFTER_CD_MS);
    }
  }, 0);
}

function attach(
  c: TerminalConnection,
  a: ConnectAttempt,
  session: TerminalSession,
  tmux: TmuxSessionsV1,
  sessionName: string,
  created?: number,
): void {
  void tmux
    .attachOrCreate(
      tmuxHandle(a.conn, a.shellStream),
      sessionName,
      undefined,
      a.serverHostId ?? a.id,
    )
    .catch(() => {});
  session.tmuxSessionName = sessionName;
  session.tmuxSessionCreated = created ?? null;
  c.sshLogger.info("Attached to a tmux session", {
    operation: "tmux_attach",
    sessionName,
    hostId: a.id,
  });
  tellOwner(c, session, {
    type: "tmux_session_attached",
    sessionName,
    created,
  });
}

async function autoTmux(
  c: TerminalConnection,
  a: ConnectAttempt,
  session: TerminalSession,
  tmux: TmuxSessionsV1,
): Promise<void> {
  const shell = tmuxHandle(a.conn, a.shellStream);
  const { available, sessions } = await tmux.detect(shell);
  if (!available) {
    c.sshLogger.warn("tmux not found on remote host", {
      operation: "tmux_detection",
      hostId: a.id,
    });
    tellOwner(c, session, {
      type: "tmux_unavailable",
      message:
        "tmux is not installed on the remote host. Falling back to standard shell.",
    });
    runFirstCommands(a);
    return;
  }

  // A tab whose session ended goes back to the tmux session it was showing,
  // however many the host has. That one has its own state, so the first
  // commands are not run in it.
  const previous = a.tmuxReattach && findTmuxSession(sessions, a.tmuxReattach);
  if (previous) {
    attach(c, a, session, tmux, previous.name, previous.created);
    return;
  }
  const plan = planTmuxAttach(sessions, a.autoTmuxAskWhenOne);
  if (plan === "attach") {
    attach(c, a, session, tmux, sessions[0].name, sessions[0].created);
    return;
  }
  if (plan !== "create") {
    // The first commands wait until the person picks one.
    tellOwner(c, session, { type: "tmux_sessions_available", sessions });
    return;
  }

  const newName = `termix-${a.id}-${Date.now().toString(36).slice(-4)}`;
  void tmux
    .attachOrCreate(shell, undefined, newName, a.serverHostId ?? a.id)
    .catch(() => {});
  const confirmed = await tmux.waitForSession(shell, newName);
  const created = await tmuxCreatedAt(tmux, shell, confirmed);
  session.tmuxSessionName = confirmed;
  session.tmuxSessionCreated = created ?? null;
  c.sshLogger.info("Created new tmux session", {
    operation: "tmux_new_session",
    sessionName: confirmed,
    hostId: a.id,
  });
  tellOwner(c, session, {
    type: "tmux_session_created",
    sessionName: confirmed,
    created,
  });
  runFirstCommands(a);
}

/** Tells the tab that has the session now, which can be a reloaded one. */
function tellOwner(
  c: TerminalConnection,
  session: TerminalSession,
  message: object,
): void {
  c.sessionManager.broadcast(session.id, message, ({ isOwner }) => isOwner);
}
