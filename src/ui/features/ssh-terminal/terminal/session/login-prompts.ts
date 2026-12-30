import { toast } from "sonner";
import type { SessionBase } from "./session-base";

/** Opening and closing what a connect asks the user. */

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

/** Closes the questions a failed or finished connect leaves open. */
export function dismissQuestions(s: SessionBase): void {
  dismissMfaPrompt(s);
  clearBrowserSignIn(s);
  clearBrowserCheck(s);
  if (s.state.hostKey) s.set({ hostKey: null });
}

/** Nothing can be answered once the socket is gone. */
export function dismissSocketPrompts(s: SessionBase): void {
  dismissQuestions(s);
  for (const question of s.state.agentQuestions)
    closeAgentQuestion(s, question.id);
  s.set({ authDialog: null, passphrase: false, tmuxPicker: null });
}
