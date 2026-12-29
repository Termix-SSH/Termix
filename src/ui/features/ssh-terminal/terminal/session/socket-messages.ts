import { armConnectTimer } from "@/features/ssh-terminal/terminal/session/connect-timer";
import { toast } from "sonner";
import type { AgentSignQuestion } from "../../../../../types/ssh-terminal/agent-prompts";
import type { LogEntry } from "@/types/connection-log";
import type { ConnectionDetails } from "@/types/connection-details";
import type { SessionBase } from "./session-base";
import type { MfaMode, TmuxSessionInfo } from "./session-types";
import type { FlowAcker } from "../flow-ack";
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
import { safeSignInUrl } from "../terminal-helpers";

/**
 * One JSON message from the server. The protocol is shared with Mobile, so
 * keep every field name. A field not listed here needs a type check.
 */
type Msg = Record<string, unknown> & {
  type?: string;
  message?: string;
  prompt?: string;
  url?: string;
  securityKey?: string;
  path?: string;
  sessionId?: string;
  created?: number;
  tmuxSession?: { name?: unknown; created?: number } | null;
  newSession?: unknown;
  data?: unknown;
};

/** The body of a connection_log message. */
interface LogData {
  level?: LogEntry["type"];
  stage?: LogEntry["stage"];
  message: string;
  details?: Record<string, unknown>;
}

const PUSH_PROMPT =
  /press enter.*(push|send)|push notification|authentication by phone/i;
const MFA_TIMEOUT_MS = 180000;
const PUSH_TIMEOUT_MS = 300000;
const BROWSER_SIGN_IN_TIMEOUT_MS = 300000;
/** As long as the server holds a connection for a browser check. */
export const BROWSER_CHECK_TIMEOUT_MS = 30 * 60 * 1000;
const CHECK_REQUIRED = "_check_required";
const CHECK_COMPLETED = "_check_completed";

function onAgentQuestion(s: SessionBase, question: AgentSignQuestion) {
  s.set({ agentQuestions: [...s.state.agentQuestions, question] });
  if (s.props.isVisible && !document.hidden) return;
  const { name, ip } = s.props.hostConfig;
  toast.info(s.t("terminal.agentPrompt.waiting", { host: name || ip }), {
    duration: question.seconds * 1000,
    id: question.id,
  });
}

export function closeAgentQuestion(s: SessionBase, id: unknown): void {
  const { agentQuestions } = s.state;
  if (!agentQuestions.some((question) => question.id === id)) return;
  toast.dismiss(id as string);
  s.set({
    agentQuestions: agentQuestions.filter((question) => question.id !== id),
  });
}

/** Closes the MFA prompt and stops its timer. */
export function dismissMfaPrompt(s: SessionBase): void {
  if (s.mfaTimer) clearTimeout(s.mfaTimer);
  s.mfaTimer = null;
  if (s.state.mfa) s.set({ mfa: null });
}

export function clearBrowserSignIn(s: SessionBase): void {
  if (s.browserSignInTimer) clearTimeout(s.browserSignInTimer);
  s.browserSignInTimer = null;
  s.set({ browserSignIn: null });
}

export function clearBrowserCheck(s: SessionBase): void {
  if (s.browserCheckTimer) clearTimeout(s.browserCheckTimer);
  s.browserCheckTimer = null;
  if (s.state.browserCheck) s.set({ browserCheck: null });
}

/**
 * `<type>_check_required`: the server holds the handshake until the user
 * passes a check in a browser, then sends `<type>_check_completed`.
 */
function onBrowserCheck(s: SessionBase, msg: Msg, type: string): void {
  const current = s.state.browserCheck;
  s.set({
    browserCheck: {
      type,
      url: safeSignInUrl(msg.url) ?? "",
      message: typeof msg.message === "string" ? msg.message : "",
      waiting: current?.type === type ? current.waiting : false,
    },
  });
  // The connect timeout waits while the check is up.
  s.clearConnectTimer();
  if (s.browserCheckTimer) clearTimeout(s.browserCheckTimer);
  s.browserCheckTimer = setTimeout(() => {
    s.browserCheckTimer = null;
    s.set({ browserCheck: null, isConnecting: false });
    s.setError(s.t("sshAuth.browserCheckTimeout"));
    s.shouldNotReconnect = true;
    s.ws?.close();
  }, BROWSER_CHECK_TIMEOUT_MS);
}

function showMfa(
  s: SessionBase,
  prompt: string,
  mode: MfaMode,
  isPassword: boolean,
  timeout: number,
): void {
  s.set({ mfa: { prompt, mode, isPassword, waiting: false } });
  s.clearConnectTimer();
  if (s.mfaTimer) clearTimeout(s.mfaTimer);
  s.mfaTimer = setTimeout(() => {
    s.set({ mfa: null });
    s.ws?.close();
  }, timeout);
}

function onData(s: SessionBase, msg: Msg, acker: FlowAcker): void {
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
  dismissMfaPrompt(s);
  clearBrowserCheck(s);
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

function onConnected(s: SessionBase, msg: Msg, ws: WebSocket): void {
  dismissMfaPrompt(s);
  clearBrowserCheck(s);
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

function onPasswordRequired(s: SessionBase, msg: Msg): void {
  const prompt: string = msg.prompt || "";
  // The backend says whether this is a confirm only push. A desktop app can be
  // linked to a server from before 27.1, which may not, so fall back to the
  // prompt text. A menu such as "Choose [1] Push, or [2] TOTP:" needs a text
  // field instead.
  const isPush =
    typeof msg.isPush === "boolean" ? msg.isPush : PUSH_PROMPT.test(prompt);
  const mode: MfaMode = isPush
    ? "push"
    : msg.echo === true
      ? "menu"
      : "password";
  showMfa(
    s,
    prompt || s.t("common.password"),
    mode,
    true,
    isPush ? PUSH_TIMEOUT_MS : MFA_TIMEOUT_MS,
  );
}

function onBrowserSignIn(s: SessionBase, msg: Msg, type: string): void {
  s.set({
    browserSignIn: {
      id: type.slice(0, -"_auth_required".length),
      label: typeof msg.label === "string" ? msg.label : "",
      url: msg.url || "",
      code: msg.securityKey || "",
    },
  });
  s.clearConnectTimer();
  if (s.browserSignInTimer) clearTimeout(s.browserSignInTimer);
  s.browserSignInTimer = setTimeout(() => {
    s.set({ browserSignIn: null });
    s.ws?.close();
  }, BROWSER_SIGN_IN_TIMEOUT_MS);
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

/** One server message. Same order and meaning as the old component. */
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
  switch (type) {
    case "pong": {
      s.pongReceived = true;
      if (typeof msg.id === "number") {
        const waiter = s.delayWaiters.get(msg.id);
        s.delayWaiters.delete(msg.id);
        waiter?.(typeof msg.sshMs === "number" ? msg.sshMs : null);
      }
      return;
    }
    case "connection_details": {
      if (typeof msg.id !== "number") return;
      const waiter = s.detailsWaiters.get(msg.id);
      s.detailsWaiters.delete(msg.id);
      waiter?.((msg.details as ConnectionDetails | null) ?? null);
      return;
    }
    case "fill_password_result":
      s.fillWaiters.shift()?.(msg.ok === true);
      return;
    case "data":
      onData(s, msg, acker);
      return;
    case "recording":
      s.set({ recording: readRecording(msg) });
      return;
    case "access_required": {
      const message: string = msg.message || s.t("terminal.unknownError");
      dismissMfaPrompt(s);
      s.log({ type: "error", stage: "auth", message });
      s.keepScrollback = false;
      s.set({
        accessRequestTab:
          typeof msg.requestTab === "string" ? msg.requestTab : null,
        accessRequestVerify: msg.requestKind === "verify",
        isConnecting: false,
      });
      s.setError(message);
      s.shouldNotReconnect = true;
      s.ws?.close();
      return;
    }
    case "error":
      onError(s, msg);
      return;
    case "connected":
      onConnected(s, msg, ws);
      return;
    case "session_ended":
      s.wasDisconnectedBySSH = true;
      s.set({ isConnected: false, isConnecting: false });
      s.shouldNotReconnect = true;
      s.endSession();
      return;
    case "disconnected":
      onDisconnected(s, msg);
      return;
    case "totp_required":
      showMfa(
        s,
        msg.prompt || s.t("terminal.totpCodeLabel"),
        "totp",
        false,
        MFA_TIMEOUT_MS,
      );
      return;
    case "totp_retry": {
      // The prompt stays while the backend asks for another code.
      const mfa = s.state.mfa;
      if (mfa) s.set({ mfa: { ...mfa, waiting: false } });
      return;
    }
    case "password_required":
      onPasswordRequired(s, msg);
      return;
    case "keyboard_interactive_available":
      s.set({ isConnecting: false });
      s.clearConnectTimer();
      return;
    case "auth_method_not_available":
      // Any other reason shows the plain "authentication required" text.
      s.set({
        authDialog:
          msg.reason === "missing_secret" ? "required" : "no_keyboard",
        isConnecting: false,
      });
      s.clearConnectTimer();
      return;
    case "cwd": {
      const waiter = s.cwdWaiters.shift();
      if (waiter) waiter(msg.path as string);
      else s.props.onOpenFileManager?.(msg.path as string);
      return;
    }
    case "open_file_in_editor":
      s.props.onOpenFileInEditor?.(msg.path as string);
      return;
    case "passphrase_required":
      s.set({ passphrase: true, isConnecting: false });
      s.clearConnectTimer();
      return;
    case "host_key_verification_required":
    case "host_key_changed":
      s.set({
        hostKey: {
          scenario: type === "host_key_changed" ? "changed" : "new",
          data: msg.data as Record<string, unknown>,
        },
      });
      s.clearConnectTimer();
      return;
    case "agent_sign_request":
      onAgentQuestion(s, msg.data as AgentSignQuestion);
      return;
    case "agent_sign_done":
      closeAgentQuestion(s, (msg.data as { id?: unknown } | undefined)?.id);
      return;
    case "sessionCreated":
      if (!msg.sessionId) return;
      s.sessionId = msg.sessionId;
      s.props.onSessionReady?.(msg.sessionId);
      patchTabSession(s, msg.sessionId);
      return;
    case "sessionAttached":
      onSessionAttached(s, msg);
      return;
    case "sessionExpired":
      s.isAttachingSession = false;
      s.sessionId = null;
      s.wasSessionExpired = true;
      patchTabSession(s, null);
      s.ws?.close();
      return;
    case "sessionTakenOver": {
      // Another window has the session now. Taking it straight back makes
      // the two windows take it from each other forever.
      const message = s.t("terminal.sessionTakenOver");
      s.sessionId = null;
      s.shouldNotReconnect = true;
      s.set({ isConnected: false, isConnecting: false });
      s.setError(message);
      s.log({ type: "warning", stage: "connection", message });
      s.ws?.close();
      return;
    }
    case "tmux_capture": {
      const pending = s.captureRequest;
      if (pending && pending.id === msg.requestId) {
        s.captureRequest = null;
        s.fullCopy =
          typeof msg.text === "string" && msg.text
            ? { selection: pending.selection, text: msg.text }
            : null;
      }
      return;
    }
    case "tmux_sessions_available":
      s.set({ tmuxPicker: msg.sessions as TmuxSessionInfo[] });
      return;
    case "tmux_session_created":
    case "tmux_session_attached":
      onTmuxAttached(s, msg);
      return;
    case "tmux_unavailable": {
      const message = s.t("terminal.tmuxUnavailable");
      setTimeout(() => toast.warning(message, { duration: 8000 }), 500);
      s.log({ type: "warning", stage: "connection", message });
      return;
    }
    case "tmux_detached":
      s.tmuxSessionName = null;
      s.tmuxReattach = null;
      s.set({ isTmuxAttached: false });
      toast.info(s.t("terminal.tmuxDetached"), { duration: 8000 });
      return;
    case "connection_log": {
      const data = msg.data as LogData | undefined;
      if (data) {
        s.log({
          type: data.level || "info",
          stage: data.stage || "auth",
          message: data.message,
          details: data.details,
        });
        // Waking the host takes minutes; the server says when it goes on.
        if (data.stage === "wake" && !s.state.isConnected) {
          if (data.details?.waiting) s.clearConnectTimer();
          else armConnectTimer(s);
        }
      }
      return;
    }
  }
  if (typeof type !== "string") return;
  if (msg.kind === "browser" && type.endsWith("_auth_required")) {
    onBrowserSignIn(s, msg, type);
    return;
  }
  if (type.endsWith(CHECK_REQUIRED) && type.length > CHECK_REQUIRED.length) {
    onBrowserCheck(s, msg, type.slice(0, -CHECK_REQUIRED.length));
    return;
  }
  if (type.endsWith(CHECK_COMPLETED)) {
    const checked = type.slice(0, -CHECK_COMPLETED.length);
    if (s.state.browserCheck?.type === checked) clearBrowserCheck(s);
  }
}
