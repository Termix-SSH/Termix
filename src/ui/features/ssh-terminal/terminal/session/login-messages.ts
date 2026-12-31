import { toast } from "sonner";
import type { AgentSignQuestion } from "../../../../../types/ssh-terminal/agent-prompts";
import type { SessionBase } from "./session-base";
import type { MfaMode } from "./session-types";
import type { FlowAcker } from "../flow-ack";
import { safeSignInUrl } from "../terminal-helpers";
import { clearBrowserCheck, closeAgentQuestion } from "./login-prompts";

/**
 * One JSON message from the server. The protocol is shared with Mobile, so
 * keep every field name. A field not listed here needs a type check.
 */
export type Msg = Record<string, unknown> & {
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

/** The socket a message came from. */
export interface MessageSource {
  ws: WebSocket;
  acker: FlowAcker;
}

export type MessageHandler = (
  s: SessionBase,
  msg: Msg,
  from: MessageSource,
) => void;

const PUSH_PROMPT =
  /press enter.*(push|send)|push notification|authentication by phone/i;
const MFA_TIMEOUT_MS = 180000;
const PUSH_TIMEOUT_MS = 300000;
const BROWSER_SIGN_IN_TIMEOUT_MS = 300000;
/** As long as the server holds a connection for a browser check. */
export const BROWSER_CHECK_TIMEOUT_MS = 30 * 60 * 1000;
const AUTH_REQUIRED = "_auth_required";
const CHECK_REQUIRED = "_check_required";
const CHECK_COMPLETED = "_check_completed";

function showMfa(
  s: SessionBase,
  mfa: { prompt: string; mode: MfaMode; isPassword: boolean; retry?: boolean },
  timeout: number,
): void {
  s.set({ mfa: { ...mfa, retry: mfa.retry === true, waiting: false } });
  s.clearConnectTimer();
  if (s.mfaTimer) clearTimeout(s.mfaTimer);
  s.mfaTimer = setTimeout(() => {
    s.set({ mfa: null });
    s.ws?.close();
  }, timeout);
}

function askForCode(s: SessionBase, msg: Msg): void {
  showMfa(
    s,
    {
      prompt: msg.prompt || s.t("terminal.totpCodeLabel"),
      mode: "totp",
      isPassword: false,
      retry: msg.type === "totp_retry",
    },
    MFA_TIMEOUT_MS,
  );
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
    { prompt: prompt || s.t("common.password"), mode, isPassword: true },
    isPush ? PUSH_TIMEOUT_MS : MFA_TIMEOUT_MS,
  );
}

function onAgentQuestion(s: SessionBase, question: AgentSignQuestion) {
  s.set({ agentQuestions: [...s.state.agentQuestions, question] });
  if (s.props.isVisible && !document.hidden) return;
  const { name, ip } = s.props.hostConfig;
  toast.info(s.t("terminal.agentPrompt.waiting", { host: name || ip }), {
    duration: question.seconds * 1000,
    id: question.id,
  });
}

function onBrowserSignIn(s: SessionBase, msg: Msg, type: string): void {
  s.set({
    browserSignIn: {
      id: type.slice(0, -AUTH_REQUIRED.length),
      label: typeof msg.label === "string" ? msg.label : "",
      url: msg.url || "",
      code: msg.securityKey || "",
    },
  });
  s.clearConnectTimer();
  if (s.browserSignInTimer) clearTimeout(s.browserSignInTimer);
  s.browserSignInTimer = setTimeout(() => {
    s.browserSignInTimer = null;
    s.set({ browserSignIn: null });
    s.ws?.close();
  }, BROWSER_SIGN_IN_TIMEOUT_MS);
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

/** The connect timeout stops while a dialog waits for an answer. */
function openPrompt(
  s: SessionBase,
  patch: Parameters<SessionBase["set"]>[0],
): void {
  s.set(patch);
  s.clearConnectTimer();
}

function onHostKey(s: SessionBase, msg: Msg): void {
  openPrompt(s, {
    hostKey: {
      scenario: msg.type === "host_key_changed" ? "changed" : "new",
      data: msg.data as Record<string, unknown>,
    },
  });
}

/** What the server asks while it logs in. */
export const LOGIN_MESSAGES: Array<[string, MessageHandler]> = [
  ["totp_required", askForCode],
  ["totp_retry", askForCode],
  ["password_required", onPasswordRequired],
  [
    "keyboard_interactive_available",
    (s) => openPrompt(s, { isConnecting: false }),
  ],
  [
    "auth_method_not_available",
    // Any other reason shows the plain "authentication required" text.
    (s, msg) =>
      openPrompt(s, {
        authDialog:
          msg.reason === "missing_secret" ? "required" : "no_keyboard",
        isConnecting: false,
      }),
  ],
  [
    "passphrase_required",
    (s) => openPrompt(s, { passphrase: true, isConnecting: false }),
  ],
  ["host_key_verification_required", onHostKey],
  ["host_key_changed", onHostKey],
  [
    "agent_sign_request",
    (s, msg) => onAgentQuestion(s, msg.data as AgentSignQuestion),
  ],
  [
    "agent_sign_done",
    (s, msg) =>
      closeAgentQuestion(s, (msg.data as { id?: unknown } | undefined)?.id),
  ],
];

/** Sign in helpers name their own messages, so these go by how they end. */
export function onHelperMessage(s: SessionBase, msg: Msg, type: string): void {
  if (msg.kind === "browser" && type.endsWith(AUTH_REQUIRED)) {
    onBrowserSignIn(s, msg, type);
  } else if (
    type.endsWith(CHECK_REQUIRED) &&
    type.length > CHECK_REQUIRED.length
  ) {
    onBrowserCheck(s, msg, type.slice(0, -CHECK_REQUIRED.length));
  } else if (type.endsWith(CHECK_COMPLETED)) {
    const checked = type.slice(0, -CHECK_COMPLETED.length);
    if (s.state.browserCheck?.type === checked) clearBrowserCheck(s);
  }
}
