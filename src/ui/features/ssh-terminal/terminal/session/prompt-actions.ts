import type { AgentSignAnswer } from "../../../../../types/ssh-terminal/agent-prompts";
import type { TerminalSession } from "./terminal-session";
import {
  clearBrowserCheck,
  clearBrowserSignIn,
  closeAgentQuestion,
  dismissMfaPrompt,
} from "./socket-messages";
import { safeSignInUrl } from "../terminal-helpers";

/** What the sign in prompts send back. Same messages as before. */

export function submitMfa(s: TerminalSession, code: string): void {
  const mfa = s.state.mfa;
  if (!mfa || !s.ws) return;
  const push = mfa.mode === "push";
  if (!code && !push) return;
  s.send({
    type: mfa.isPassword ? "password_response" : "totp_response",
    data: { code },
  });
  if (push) {
    // The server waits for the phone; keep the prompt in a waiting state.
    // Its timer runs on until "connected" or "error".
    s.set({ mfa: { ...mfa, waiting: true } });
    return;
  }
  dismissMfaPrompt(s);
}

export function cancelMfa(s: TerminalSession): void {
  dismissMfaPrompt(s);
  s.props.onClose?.();
}

export function continueBrowserSignIn(s: TerminalSession): void {
  const signIn = s.state.browserSignIn;
  if (!signIn || !s.ws) return;
  s.send({ type: `${signIn.id}_auth_continue`, data: {} });
  clearBrowserSignIn(s);
}

export function cancelBrowserSignIn(s: TerminalSession): void {
  clearBrowserSignIn(s);
  s.props.onClose?.();
}

export function openBrowserSignIn(s: TerminalSession): void {
  const url = safeSignInUrl(s.state.browserSignIn?.url);
  if (url) window.open(url, "_blank", "noopener,noreferrer");
}

export function openBrowserCheck(s: TerminalSession): void {
  const check = s.state.browserCheck;
  const url = safeSignInUrl(check?.url);
  if (!check || !url) return;
  window.open(url, "_blank", "noopener,noreferrer");
  s.set({ browserCheck: { ...check, waiting: true } });
}

/** Gives up on the check: the server is still holding the connection. */
export function cancelBrowserCheck(s: TerminalSession): void {
  clearBrowserCheck(s);
  s.shouldNotReconnect = true;
  s.ws?.close();
  s.props.onClose?.();
}

function reconnectWithCredentials(
  s: TerminalSession,
  credentials: { password?: string; sshKey?: string; keyPassword?: string },
): boolean {
  const term = s.term;
  if (!s.ws || !term) return false;
  const hc = s.props.hostConfig;
  const data: Record<string, unknown> = {
    cols: term.cols,
    rows: term.rows,
    ...credentials,
    hostConfig: {
      ...hc,
      ...("password" in credentials ? { password: credentials.password } : {}),
      ...("sshKey" in credentials ? { key: credentials.sshKey } : {}),
      keyPassword: credentials.keyPassword,
    },
  };
  s.send({ type: "reconnect_with_credentials", data });
  return true;
}

export function submitAuth(
  s: TerminalSession,
  credentials: { password?: string; sshKey?: string; keyPassword?: string },
): void {
  if (
    reconnectWithCredentials(s, {
      password: credentials.password,
      sshKey: credentials.sshKey,
      keyPassword: credentials.keyPassword,
    })
  ) {
    s.set({ authDialog: null, isConnecting: true });
  }
}

export function submitPassphrase(s: TerminalSession, passphrase: string): void {
  if (reconnectWithCredentials(s, { keyPassword: passphrase })) {
    s.set({ passphrase: false, isConnecting: true });
  }
}

export function cancelAuthPrompt(
  s: TerminalSession,
  which: "authDialog" | "passphrase",
): void {
  s.set(which === "authDialog" ? { authDialog: null } : { passphrase: false });
  s.props.onClose?.();
}

export function answerHostKey(s: TerminalSession, accept: boolean): void {
  if (s.ws) {
    s.ws.send(
      JSON.stringify({
        type: "host_key_verification_response",
        data: { action: accept ? "accept" : "reject" },
      }),
    );
  }
  s.set({ hostKey: null });
  if (!accept) {
    s.set({ isConnecting: false });
    s.setError(s.t("terminal.hostKeyRejected"));
  }
}

export function answerAgentQuestion(
  s: TerminalSession,
  id: string,
  answer: AgentSignAnswer,
): void {
  s.send({ type: "agent_sign_answer", data: { id, answer } });
  closeAgentQuestion(s, id);
}

export function pickTmuxSession(s: TerminalSession, name: string): void {
  const picked = s.state.tmuxPicker?.find((item) => item.name === name);
  s.tmuxReattach = picked
    ? { name: picked.name, created: picked.created }
    : null;
  s.set({ tmuxPicker: null });
  s.send({
    type: "tmux_attach",
    data: { sessionName: name, created: picked?.created },
  });
  setTimeout(() => s.term?.focus(), 50);
}

export function newTmuxSession(s: TerminalSession): void {
  s.set({ tmuxPicker: null });
  s.send({ type: "tmux_attach", data: { sessionName: "" } });
  setTimeout(() => s.term?.focus(), 50);
}

export function cancelTmuxPicker(s: TerminalSession): void {
  s.tmuxReattach = null;
  s.set({ tmuxPicker: null });
}
