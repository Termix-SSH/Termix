import { retryDelay } from "@/lib/wait";
import type { TerminalSession } from "./terminal-session";
import {
  CONNECT_TIMEOUT_MS,
  MAX_RECONNECT_ATTEMPTS,
  PING_INTERVAL_MS,
  QUICK_EXIT_MS,
} from "./session-types";
import { connectLink } from "./link";
import { closeAgentQuestion, handleSocketMessage } from "./socket-messages";
import {
  TerminalLocalEcho,
  resolveLocalEchoMode,
} from "../../lib/terminal-local-echo";
import { createFlowAcker } from "../flow-ack";
import type { TerminalHostConfig } from "../terminal-types";
import { getErrorMessage } from "@/lib/error-message";
import {
  asksForUsername,
  recentUsernames as readRecentUsernames,
} from "@/lib/ask-username";
import { resolveConnectionOrigin } from "@/lib/connection-origin";
import { pluginWsUrl } from "@/lib/plugin-transport";
import { hydrateLocalSharedHostAuth } from "@/lib/remote-server-api";
import { isElectron } from "@/lib/electron";

/** Connects a visible tab that is not connected and has nothing pending. */
export function autoConnect(s: TerminalSession): void {
  const term = s.term;
  const st = s.state;
  if (!term || s.stopped || !s.props.isVisible) return;
  if (st.isConnected || st.isConnecting) return;
  if (s.isReconnecting || s.reconnectTimer !== null) return;
  if (s.shouldNotReconnect) return;
  const rs = s.ws?.readyState;
  if (rs === WebSocket.OPEN || rs === WebSocket.CONNECTING) return;
  s.set({ isConnecting: true });
  s.fitTerminal();
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (s.disposed || s.stopped) return;
      s.fitTerminal();
      if (term.cols > 0 && term.rows > 0) {
        s.scheduleNotify(term.cols, term.rows);
        void s.connectToHost(term.cols, term.rows);
      }
    }),
  );
}

export function attemptReconnection(s: TerminalSession): void {
  if (
    s.stopped ||
    s.shouldNotReconnect ||
    s.isReconnecting ||
    s.connecting ||
    s.wasDisconnectedBySSH ||
    s.reconnectTimer !== null
  )
    return;
  if (s.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
    s.keepScrollback = false;
    s.shouldNotReconnect = true;
    s.set({ isConnecting: false, showDisconnected: true });
    s.log({
      type: "error",
      stage: "connection",
      message: s.t("terminal.maxReconnectAttemptsReached"),
    });
    return;
  }
  s.isReconnecting = true;
  if (!s.isAttachingSession && !s.keepScrollback) s.term?.clear();
  s.reconnectAttempts++;
  s.set({ reconnectAttempt: s.reconnectAttempts });
  s.log({
    type: "info",
    stage: "connection",
    message: s.t("terminal.reconnecting", {
      attempt: s.reconnectAttempts,
      max: MAX_RECONNECT_ATTEMPTS,
    }),
  });
  const delay = retryDelay(s.reconnectAttempts - 1, 2000, 8000);
  s.reconnectTimer = setTimeout(() => {
    s.reconnectTimer = null;
    if (s.stopped || s.shouldNotReconnect || s.wasDisconnectedBySSH) {
      s.isReconnecting = false;
      return;
    }
    if (s.reconnectAttempts > MAX_RECONNECT_ATTEMPTS) {
      s.isReconnecting = false;
      return;
    }
    const term = s.term;
    if (term) {
      if (!s.isAttachingSession && !s.keepScrollback) term.clear();
      void s.connectToHost(term.cols, term.rows);
    }
    s.isReconnecting = false;
  }, delay);
}

export async function connectToHost(
  s: TerminalSession,
  cols: number,
  rows: number,
): Promise<void> {
  if (s.connecting || s.disposed) return;
  if (s.props.link) {
    connectLink(s, s.props.link, { cols, rows });
    return;
  }
  const hc = s.props.hostConfig;
  if (asksForUsername(hc.username) && !s.askedUsername) {
    s.set({ askingUsername: true });
    return;
  }
  s.connecting = true;
  s.attemptId++;
  s.wasConnected = false;
  if (!s.isReconnecting) {
    s.reconnectAttempts = 0;
    s.shouldNotReconnect = false;
  }
  let outbound = hc;
  const origin = isElectron()
    ? await resolveConnectionOrigin({
        connectionOrigin: hc.connectionOrigin as
          "local" | "remote" | null | undefined,
      })
    : "local";
  s.sessionOrigin = origin === "remote" ? "remote" : "local";
  const resolved = await pluginWsUrl("ssh-terminal", "/terminal", { origin });
  if (!resolved) {
    s.set({ isConnected: false, isConnecting: false });
    s.setError(s.t("errors.remoteServerRequired"));
    s.connecting = false;
    return;
  }
  if (isElectron() && origin === "local") {
    try {
      outbound = await hydrateLocalSharedHostAuth(hc);
    } catch (error) {
      const message = getErrorMessage(
        error,
        s.t("terminal.sharedAuthLoadFailed"),
      );
      s.set({ isConnected: false, isConnecting: false });
      s.setError(message);
      s.log({ type: "error", stage: "auth", message });
      s.connecting = false;
      return;
    }
  }
  if (s.askedUsername) outbound = { ...outbound, username: s.askedUsername };
  if (s.disposed) {
    s.connecting = false;
    return;
  }
  if (s.ws && s.ws.readyState !== WebSocket.CLOSED) {
    s.inputDisposable?.dispose();
    s.inputDisposable = null;
    s.ws.close();
  }
  s.stopPing();
  s.clearConnectTimer();
  const ws = new WebSocket(resolved.url, resolved.protocols);
  s.ws = ws;
  s.connectMessages = [];
  s.zmodem.attach(ws, (bytes) => s.term?.write(bytes));
  s.wasDisconnectedBySSH = false;
  s.setError(null);
  s.shouldNotReconnect = false;
  s.isReconnecting = false;
  s.set({ isConnecting: true, recording: null });
  listen(s, ws, cols, rows, outbound);
}

export function listen(
  s: TerminalSession,
  ws: WebSocket,
  cols: number,
  rows: number,
  outbound: TerminalHostConfig,
): void {
  const acker = createFlowAcker((chars) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "ack", data: chars }));
    }
  });
  const attempt = s.attemptId;
  const current = () => !s.disposed && s.ws === ws && attempt === s.attemptId;
  ws.addEventListener("open", () => {
    if (current()) onOpen(s, ws, cols, rows, outbound);
  });
  ws.addEventListener("message", (event) => {
    if (!current()) return;
    try {
      handleSocketMessage(s, JSON.parse(event.data), ws, acker);
    } catch (error) {
      console.error("WebSocket message handler error:", error);
    }
  });
  ws.addEventListener("close", (event) => {
    acker.dispose();
    if (!current()) return;
    onClose(s, event);
  });
  ws.addEventListener("error", (event) => {
    if (!current()) return;
    console.error("[WebSocket] Error:", event);
    s.connecting = false;
    s.set({ isConnected: false, isConnecting: false });
    s.setError(s.t("terminal.websocketError"));
    s.term?.clear();
    s.stopPing();
    if (s.mfaTimer) clearTimeout(s.mfaTimer);
    s.mfaTimer = null;
  });
}

export function armConnectTimer(s: TerminalSession): void {
  s.clearConnectTimer();
  s.connectTimer = setTimeout(() => {
    const st = s.state;
    if (
      !st.isConnected &&
      !st.mfa &&
      s.connectTimeoutHolds === 0 &&
      !st.connectionError
    ) {
      s.term?.clear();
      const message = s.t("terminal.connectionTimeout");
      s.setError(message);
      s.log({ type: "error", stage: "connection", message });
      s.ws?.close();
      if (s.reconnectAttempts > 0) {
        s.attemptReconnection();
      } else {
        s.set({ isConnecting: false });
        s.shouldNotReconnect = true;
      }
    }
  }, CONNECT_TIMEOUT_MS);
}

export function onOpen(
  s: TerminalSession,
  ws: WebSocket,
  cols: number,
  rows: number,
  outbound: TerminalHostConfig,
): void {
  const term = s.term;
  const hc = s.props.hostConfig;
  // Before anything else, so the server counts every chunk it sends.
  ws.send(JSON.stringify({ type: "flow_control" }));
  s.output.reset();
  // A new shell asked for nothing yet; a replay says what a live one asked.
  s.kitty?.reset();
  armConnectTimer(s);
  s.currentHostConfig = hc;

  // A restored tab attaches to its saved session once. After that, a
  // reconnect attaches to the live session it already has instead of
  // logging in to the host again; a gone session answers sessionExpired
  // and the tab then connects fresh.
  const restored = s.pendingRestoredSessionId ?? s.sessionId;
  s.pendingRestoredSessionId = null;
  const zmodem = s.env.user.zmodem;
  if (restored) {
    s.sessionId = restored;
    s.isAttachingSession = true;
    ws.send(
      JSON.stringify({
        type: "attachSession",
        data: {
          sessionId: restored,
          cols,
          rows,
          tabInstanceId: hc.instanceId,
          zmodem,
          agentPrompts: true,
        },
      }),
    );
  } else {
    s.isAttachingSession = false;
    // clear() preserves mouse modes from a dead tmux client. A fresh
    // shell must opt in again; keep scrollback and live attaches intact.
    term?.write("\x1b[?9;1000;1002;1003;1006;1016l");
    const p = s.props;
    ws.send(
      JSON.stringify({
        type: "connectToHost",
        data: {
          cols,
          rows,
          hostConfig: outbound,
          initialPath: p.initialPath,
          executeCommand: p.executeCommand,
          tmuxAttachSession: p.tmuxAttachSession,
          tmuxReattach: s.tmuxReattach ?? undefined,
          zmodem,
          agentPrompts: true,
        },
      }),
    );
  }
  s.inputDisposable?.dispose();
  s.output.localEcho = new TerminalLocalEcho(
    resolveLocalEchoMode(s.env.config.localEcho),
  );
  if (term) {
    s.inputDisposable = term.onData((data) => onTyped(s, ws, data));
  }
  s.pongReceived = true;
  s.pingTimer = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (!s.pongReceived) {
      console.warn(
        "[WebSocket] Pong timeout - connection appears dead, closing",
      );
      ws.close();
      return;
    }
    s.pongReceived = false;
    ws.send(JSON.stringify({ type: "ping" }));
  }, PING_INTERVAL_MS);
}

/** Keys and pastes from xterm. */
export function onTyped(
  s: TerminalSession,
  ws: WebSocket,
  data: string,
  /** What a key encoded for the kitty protocol types in plain terms. */
  typed = data,
): void {
  if (s.sessionEnded) {
    if (typed === "\r") s.reconnectAfterEnd();
    return;
  }
  if (ws.readyState !== WebSocket.OPEN) return;
  s.uploadedPath.userTyped(typed);
  const term = s.term;
  if ((typed === "\r" || typed === "\n") && s.props.onOpenFileInEditor) {
    const match = s.tracker.command.trim().match(/^termix\s+(.+)$/);
    if (match) {
      s.tracker.track(typed);
      s.autocomplete.clearSuggestion();
      term?.write("\r\n");
      s.send({ type: "open_file_in_editor", path: match[1].trim() });
      return;
    }
  }
  s.tracker.track(typed);
  const predicted = s.output.alternateScreen
    ? ""
    : s.output.localEcho?.handleInput(typed);
  if (predicted) term?.write(predicted);
  s.autocomplete.onTyped(typed);
  s.shell?.noteInput(typed);
  ws.send(JSON.stringify({ type: "input", data }));
  s.mirrorInput(typed);
}

export function onClose(s: TerminalSession, event: CloseEvent): void {
  s.inputDisposable?.dispose();
  s.inputDisposable = null;
  s.connecting = false;
  for (const question of s.state.agentQuestions)
    closeAgentQuestion(s, question.id);
  s.set({ isConnected: false });
  s.stopPing();
  if (s.mfaTimer) clearTimeout(s.mfaTimer);
  s.mfaTimer = null;
  s.connectTimeoutHolds = 0;
  s.emitSessionMessage({ type: "session_closed" });

  if (s.wasSessionExpired) {
    s.wasSessionExpired = false;
    void s.connectToHost(s.term?.cols || 80, s.term?.rows || 24);
    return;
  }
  if (event.code === 1006) {
    console.warn(
      "[WebSocket] Abnormal closure detected - attempting reconnection",
    );
    s.log({
      type: "warning",
      stage: "connection",
      message: s.t("terminal.websocketAbnormalClose"),
    });
    // A failed reconnect attempt never got connected, so wasConnected is
    // false for it too. It keeps backing off; only a tab's first
    // connection stops at the error.
    if (s.wasConnected || s.reconnectAttempts > 0) {
      s.attemptReconnection();
    } else {
      s.setError(s.t("terminal.websocketAbnormalClose"));
      s.set({ isConnecting: false });
      // Otherwise auto connect tries again right away, over and over
      // while the server can't be reached. The error line has Reconnect.
      s.shouldNotReconnect = true;
    }
    return;
  }
  if (event.code === 1008) {
    console.error("WebSocket authentication failed:", event.reason);
    const message = s.t("terminal.sessionExpiredLogin");
    s.log({ type: "error", stage: "auth", message });
    s.setError(message);
    s.set({ isConnecting: false });
    s.shouldNotReconnect = true;
    return;
  }
  if (
    !s.wasConnected &&
    !s.isAttachingSession &&
    !s.keepScrollback &&
    event.wasClean &&
    (event.code === 1005 || event.code === 1000)
  ) {
    console.error("[WebSocket] Connection rejected by server");
    const message = s.t("terminal.connectionRejected");
    s.log({ type: "error", stage: "connection", message });
    s.setError(message);
    s.set({ isConnecting: false });
    s.shouldNotReconnect = true;
    return;
  }
  if (
    !s.wasDisconnectedBySSH &&
    !s.stopped &&
    !s.shouldNotReconnect &&
    !s.connecting
  ) {
    s.wasDisconnectedBySSH = false;
    s.attemptReconnection();
  } else {
    s.set({ isConnecting: false });
  }
}

/** Reconnect from the error line, the menu or another tool. */
export function reconnect(s: TerminalSession): void {
  s.stopped = false;
  s.shouldNotReconnect = false;
  s.isReconnecting = false;
  s.connecting = false;
  s.reconnectAttempts = 0;
  s.wasDisconnectedBySSH = false;
  s.wasConnected = false;
  s.setError(null);
  s.set({ showDisconnected: false, reconnectAttempt: 0 });
  const term = s.term;
  if (term) {
    // A device keeps running while it is unplugged; its old output stays.
    if (!s.props.link) term.clear();
    void s.connectToHost(term.cols, term.rows);
  }
}

/** Enter after the shell ended starts a new one in the same tab. */
export function reconnectAfterEnd(s: TerminalSession): void {
  const term = s.term;
  if (!term) return;
  s.stopped = false;
  s.sessionEnded = false;
  s.sessionId = null;
  s.shouldNotReconnect = false;
  s.isReconnecting = false;
  s.connecting = false;
  s.reconnectAttempts = 0;
  s.wasDisconnectedBySSH = false;
  s.wasConnected = false;
  s.keepScrollback = true;
  s.setError(null);
  void s.connectToHost(term.cols, term.rows);
}

/** Closes the tab when the shell ends, unless it should stay to show output. */
export function endSession(s: TerminalSession): void {
  // A shell that ends right away is a refusal (a gateway, a forced
  // command): keep its message on screen.
  const quickExit = Date.now() - s.connectedAt < QUICK_EXIT_MS;
  if (!s.env.config.keepOpenOnExit && !quickExit) {
    s.props.onClose?.();
    return;
  }
  s.sessionEnded = true;
  s.term?.write(
    `\r\n\x1b[2m${s.t("terminal.sessionEndedKeepOpen")}\x1b[0m\r\n`,
  );
}

export function disconnect(s: TerminalSession): void {
  s.stopped = true;
  s.shouldNotReconnect = true;
  s.isReconnecting = false;
  s.clearTimers();
  s.send({ type: "disconnect" });
  s.sessionId = null;
  s.ws?.close();
  s.set({ isConnected: false, isConnecting: false });
}

/** The $ask username prompt was answered. */
export function submitUsername(
  s: TerminalSession,
  name: string,
  remember: (name: string) => void,
): void {
  const term = s.term;
  if (!term) return;
  s.askedUsername = name;
  remember(name);
  s.set({ askingUsername: false });
  s.setError(null);
  void s.connectToHost(term.cols, term.rows);
}

export function recentUsernames(s: TerminalSession): string[] {
  return readRecentUsernames(s.props.hostConfig.id);
}
