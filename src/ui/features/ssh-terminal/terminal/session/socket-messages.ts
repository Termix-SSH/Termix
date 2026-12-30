import { armConnectTimer } from "@/features/ssh-terminal/terminal/session/connect-timer";
import { toast } from "sonner";
import type { LogEntry } from "@/types/connection-log";
import type { ConnectionDetails } from "@/types/connection-details";
import type { SessionBase } from "./session-base";
import type { TmuxSessionInfo } from "./session-types";
import type { FlowAcker } from "../flow-ack";
import {
  LOGIN_MESSAGES,
  onHelperMessage,
  type MessageHandler,
  type MessageSource,
  type Msg,
} from "./login-messages";
import {
  clearBrowserCheck,
  dismissMfaPrompt,
  dismissQuestions,
} from "./login-prompts";
import { maybeOfferPasswordFill } from "./password-fill";
import {
  readRecording,
  recordingRefusal,
} from "@/features/session-recording/live";
import { shouldRunPostConnect } from "../post-connect";
import { rememberTmuxSession } from "../tmux-reattach";
import {
  isAtPasswordPrompt as isWaitingAtPasswordPrompt,
  stripAnsi,
} from "../../../../../types/ssh-terminal/password-prompt";
import { reportPasswordPrompt } from "../../terminal-tools/broadcast/broadcast-store";
import { invokeAction, patchOpenTab } from "@/app-api";

/** The body of a connection_log message. */
interface LogData {
  level?: LogEntry["type"];
  stage?: LogEntry["stage"];
  message: string;
  details?: Record<string, unknown>;
}

function onData(s: SessionBase, msg: Msg, { acker }: MessageSource): void {
  const term = s.term;
  if (!term) return;
  if (typeof msg.data !== "string") {
    const text = String(msg.data);
    s.times?.beforeWrite(text);
    term.write(s.output.process(text));
    s.autocomplete.scheduleSuggestion();
    return;
  }
  const data: string = msg.data;
  for (const listener of s.outputListeners) listener(data);
  s.autocomplete.dismissList();
  if (msg.replay !== true) s.tracker.output(data);
  const drawn = data.length;
  const write = () =>
    term.write(s.output.process(data), () => acker.drawn(drawn));
  if (msg.replay !== true) {
    s.times?.beforeWrite(data);
    write();
  } else {
    s.times?.beforeReplay();
    const redraw = () => {
      // The replay has everything again, so it takes the place of the old
      // screen instead of landing under it.
      term.write("\x1b[0m\x1b[r\x1b[H\x1b[2J\x1b[3J");
      if (s.shell) s.shell.writeReplay(write);
      else write();
    };
    if (s.kitty) s.kitty.writeReplay(redraw);
    else redraw();
  }
  s.autocomplete.scheduleSuggestion();
  // Newer sudo colors its prompt; strip escapes before matching.
  const stripped = stripAnsi(data);
  s.outputTail = (s.outputTail + stripped).slice(-200);
  s.passwordInput = isWaitingAtPasswordPrompt(s.outputTail);
  const tabId = s.props.sessionTabId;
  if (tabId) reportPasswordPrompt(tabId, s.passwordInput);
  maybeOfferPasswordFill(s, stripped);
}

/** Ends the session with a reason that trying again does not change. */
function stopFor(s: SessionBase, message: string): void {
  s.keepScrollback = false;
  s.setError(message);
  s.set({ isConnecting: false });
  s.shouldNotReconnect = true;
  s.ws?.close();
}

function onError(s: SessionBase, msg: Msg): void {
  const refused = recordingRefusal(msg);
  const message: string =
    refused || msg.message || s.t("terminal.unknownError");
  const lower = message.toLowerCase();
  dismissQuestions(s);
  s.log({ type: "error", stage: "connection", message });
  if (refused) {
    stopFor(s, message);
    return;
  }
  if (
    lower.includes("connection") ||
    lower.includes("timeout") ||
    lower.includes("network")
  ) {
    if (s.keepScrollback && !s.stopped) {
      // The host is still unreachable; try again after the backoff.
      s.connecting = false;
      s.wasDisconnectedBySSH = false;
      s.attemptReconnection();
      return;
    }
    s.setError(message);
    s.set({ isConnected: false, isConnecting: false });
    s.term?.clear();
    s.wasDisconnectedBySSH = false;
    return;
  }
  if (
    (lower.includes("auth") && lower.includes("failed")) ||
    lower.includes("permission denied") ||
    (lower.includes("invalid") &&
      (lower.includes("password") || lower.includes("key"))) ||
    lower.includes("incorrect password")
  ) {
    stopFor(s, message);
    return;
  }
  s.setError(message);
  s.set({ isConnecting: false });
}

function onConnected(s: SessionBase, msg: Msg, { ws }: MessageSource): void {
  dismissQuestions(s);
  s.connectedAt = Date.now();
  s.keepScrollback = false;
  s.wasConnected = true;
  s.connecting = false;
  if (shouldRunPostConnect(msg) || s.props.link) s.shell?.restart();
  s.setError(null);
  s.set({ isConnected: true, isConnecting: false, reconnectAttempt: 0 });
  s.clearConnectTimer();
  s.log({
    type: "success",
    stage: "connection",
    message: s.t(
      s.reconnectAttempts > 0 ? "terminal.reconnected" : "terminal.connected",
    ),
  });
  s.reconnectAttempts = 0;
  s.isReconnecting = false;
  void s.logTerminalActivity();
  if (!shouldRunPostConnect(msg)) return;
  setTimeout(() => void runPostConnect(s, ws), 100);
}

/** Env exports, the startup snippet and auto mosh, on a brand new shell only. */
async function runPostConnect(s: SessionBase, ws: WebSocket): Promise<void> {
  const hc = s.props.hostConfig;
  const send = (data: string) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "input", data }));
    }
  };
  const sshOptions = hc.sshOptions as
    | { environmentVariables?: { key: string; value: string }[] }
    | null
    | undefined;
  for (const envVar of sshOptions?.environmentVariables ?? []) {
    if (envVar.key && envVar.value) {
      send(`export ${envVar.key}="${envVar.value}"\n`);
    }
  }
  // The snippets plugin owns a host's startup command; while it is off
  // nothing runs.
  try {
    const startup = await invokeAction(
      "snippets.startupCommand", // plugin-id-ok: released startup command action
      s.env.settingsHost,
      { ip: hc.ip, username: hc.username, port: hc.port, name: hc.name },
    );
    if (typeof startup === "string") send(startup + "\n");
  } catch (err) {
    console.warn("Failed to run the startup command:", err);
  }
  const config = s.env.config;
  if (config.autoMosh) send(config.moshCommand + "\n");
}

function onDisconnected(s: SessionBase, msg: Msg): void {
  clearBrowserCheck(s);
  s.wasDisconnectedBySSH = true;
  s.shouldNotReconnect = true;
  s.set({ isConnected: false, isConnecting: false });
  if (msg.graceful) {
    s.wasConnected = false;
    s.endSession();
    return;
  }
  if (s.wasConnected) {
    s.wasConnected = false;
    if (s.env.config.autoReconnect && !s.stopped) {
      s.wasDisconnectedBySSH = false;
      s.shouldNotReconnect = false;
      s.reconnectAttempts = 0;
      s.keepScrollback = true;
      s.term?.write(
        `\r\n\x1b[2m${s.t("terminal.autoReconnecting")}\x1b[0m\r\n`,
      );
      s.attemptReconnection();
    } else {
      s.set({ showDisconnected: true });
    }
    return;
  }
  if (!s.state.connectionError) {
    s.setError(msg.message || s.t("terminal.connectionRejected"));
  }
}

function onAccessRequired(s: SessionBase, msg: Msg): void {
  const message: string = msg.message || s.t("terminal.unknownError");
  dismissMfaPrompt(s);
  s.log({ type: "error", stage: "auth", message });
  s.set({
    accessRequestTab:
      typeof msg.requestTab === "string" ? msg.requestTab : null,
    accessRequestVerify: msg.requestKind === "verify",
  });
  stopFor(s, message);
}

function onSessionAttached(s: SessionBase, msg: Msg): void {
  s.isAttachingSession = false;
  s.wasConnected = true;
  s.connecting = false;
  s.shouldNotReconnect = false;
  s.setError(null);
  s.set({ isConnected: true, isConnecting: false, reconnectAttempt: 0 });
  s.clearConnectTimer();
  if (s.reconnectTimer) clearTimeout(s.reconnectTimer);
  s.reconnectTimer = null;
  s.reconnectAttempts = 0;
  s.isReconnecting = false;
  void s.logTerminalActivity();
  // A restored tab learns its tmux session here, for the next time it has
  // to log in anew.
  if (msg.tmuxSession === null) {
    s.tmuxReattach = null;
  } else if (typeof msg.tmuxSession?.name === "string") {
    s.tmuxReattach = rememberTmuxSession(
      s.tmuxReattach,
      msg.tmuxSession.name,
      msg.tmuxSession.created,
    );
  }
  s.log({
    type: "success",
    stage: "connection",
    message: s.t("terminal.reconnected"),
  });
}

function onTmuxAttached(s: SessionBase, msg: Msg): void {
  const name = typeof msg.sessionName === "string" ? msg.sessionName : "";
  s.tmuxSessionName = name || "(active)";
  s.tmuxReattach = rememberTmuxSession(s.tmuxReattach, name, msg.created);
  s.set({ isTmuxAttached: true });
  s.log({
    type: "info",
    stage: "connection",
    message:
      msg.type === "tmux_session_created"
        ? s.t("terminal.tmuxSessionCreated", { name: name || "new" })
        : s.t("terminal.tmuxSessionAttached", { name }),
  });
}

function patchTabSession(s: SessionBase, sessionId: string | null): void {
  const instanceId = s.props.hostConfig.instanceId;
  if (!instanceId) return;
  patchOpenTab(instanceId, { backendSessionId: sessionId }).catch(() => {});
}

function onSessionCreated(s: SessionBase, msg: Msg): void {
  if (!msg.sessionId) return;
  s.sessionId = msg.sessionId;
  s.props.onSessionReady?.(msg.sessionId);
  patchTabSession(s, msg.sessionId);
}

function onSessionExpired(s: SessionBase): void {
  s.isAttachingSession = false;
  s.sessionId = null;
  s.wasSessionExpired = true;
  // What the lost session printed stays above the new one.
  if (s.reconnectAttempts > 0) s.keepScrollback = true;
  patchTabSession(s, null);
  s.ws?.close();
}

/**
 * Another window has the session now. Taking it straight back makes the two
 * windows take it from each other forever.
 */
function onTakenOver(s: SessionBase): void {
  const message = s.t("terminal.sessionTakenOver");
  s.sessionId = null;
  s.shouldNotReconnect = true;
  s.set({ isConnected: false, isConnecting: false });
  s.setError(message);
  s.log({ type: "warning", stage: "connection", message });
  s.ws?.close();
}

function onSessionEnded(s: SessionBase): void {
  s.wasDisconnectedBySSH = true;
  s.set({ isConnected: false, isConnecting: false });
  s.shouldNotReconnect = true;
  s.endSession();
}

function onPong(s: SessionBase, msg: Msg): void {
  s.pongReceived = true;
  if (typeof msg.id !== "number") return;
  const waiter = s.delayWaiters.get(msg.id);
  s.delayWaiters.delete(msg.id);
  waiter?.(typeof msg.sshMs === "number" ? msg.sshMs : null);
}

function onDetails(s: SessionBase, msg: Msg): void {
  if (typeof msg.id !== "number") return;
  const waiter = s.detailsWaiters.get(msg.id);
  s.detailsWaiters.delete(msg.id);
  waiter?.((msg.details as ConnectionDetails | null) ?? null);
}

function onCwd(s: SessionBase, msg: Msg): void {
  const waiter = s.cwdWaiters.shift();
  if (waiter) waiter(msg.path as string);
  else s.props.onOpenFileManager?.(msg.path as string);
}

function onTmuxCapture(s: SessionBase, msg: Msg): void {
  const pending = s.captureRequest;
  if (!pending || pending.id !== msg.requestId) return;
  s.captureRequest = null;
  s.fullCopy =
    typeof msg.text === "string" && msg.text
      ? { selection: pending.selection, text: msg.text }
      : null;
}

function onTmuxUnavailable(s: SessionBase): void {
  const message = s.t("terminal.tmuxUnavailable");
  setTimeout(() => toast.warning(message, { duration: 8000 }), 500);
  s.log({ type: "warning", stage: "connection", message });
}

function onTmuxDetached(s: SessionBase): void {
  s.tmuxSessionName = null;
  s.tmuxReattach = null;
  s.set({ isTmuxAttached: false });
  toast.info(s.t("terminal.tmuxDetached"), { duration: 8000 });
}

function onLog(s: SessionBase, msg: Msg): void {
  const data = msg.data as LogData | undefined;
  if (!data) return;
  s.log({
    type: data.level || "info",
    stage: data.stage || "auth",
    message: data.message,
    details: data.details,
  });
  // Waking the host takes minutes; the server says when it goes on.
  if (data.stage !== "wake" || s.state.isConnected) return;
  if (data.details?.waiting) s.clearConnectTimer();
  else armConnectTimer(s);
}

/** Every message by its type. A sign in helper's own go to onHelperMessage. */
const HANDLERS = new Map<string, MessageHandler>([
  ...LOGIN_MESSAGES,
  ["pong", onPong],
  ["connection_details", onDetails],
  [
    "fill_password_result",
    (s, msg) => s.fillWaiters.shift()?.(msg.ok === true),
  ],
  ["data", onData],
  ["recording", (s, msg) => s.set({ recording: readRecording(msg) })],
  ["access_required", onAccessRequired],
  ["error", onError],
  ["connected", onConnected],
  ["session_ended", onSessionEnded],
  ["disconnected", onDisconnected],
  ["cwd", onCwd],
  [
    "open_file_in_editor",
    (s, msg) => s.props.onOpenFileInEditor?.(msg.path as string),
  ],
  ["sessionCreated", onSessionCreated],
  ["sessionAttached", onSessionAttached],
  ["sessionExpired", onSessionExpired],
  ["sessionTakenOver", onTakenOver],
  ["tmux_capture", onTmuxCapture],
  [
    "tmux_sessions_available",
    (s, msg) => s.set({ tmuxPicker: msg.sessions as TmuxSessionInfo[] }),
  ],
  ["tmux_session_created", onTmuxAttached],
  ["tmux_session_attached", onTmuxAttached],
  ["tmux_unavailable", onTmuxUnavailable],
  ["tmux_detached", onTmuxDetached],
  ["connection_log", onLog],
]);

/** One server message. */
export function handleSocketMessage(
  s: SessionBase,
  msg: Msg,
  ws: WebSocket,
  acker: FlowAcker,
): void {
  const type = msg.type;
  if (type === "zdata") {
    if (typeof msg.data === "string") s.zmodem.feed(msg.data);
    return;
  }
  if (type !== "data" && type !== "pong") {
    s.emitSessionMessage(msg as Parameters<typeof s.emitSessionMessage>[0]);
  }
  if (typeof type !== "string") return;
  const handler = HANDLERS.get(type);
  if (handler) handler(s, msg, { ws, acker });
  else onHelperMessage(s, msg, type);
}
