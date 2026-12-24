import type { RustdeskPrompt } from "@/features/remote-desktop/RustdeskLoginPrompt";

/** The prompt a session error asks for, if it asks for one. */
export function rustdeskPromptFor(error: string): RustdeskPrompt | null {
  const code = error.trim();
  return Object.hasOwn(LOGIN_ERRORS, code) ? LOGIN_ERRORS[code] : null;
}

/** What the engine sends when RustDesk wants a password or a code. */
export const LOGIN_ERRORS: Record<string, RustdeskPrompt> = {
  "rustdesk-password-required": { kind: "password", wrong: false },
  "rustdesk-password-wrong": { kind: "password", wrong: true },
  "rustdesk-2fa-required": { kind: "code", wrong: false },
  "rustdesk-2fa-wrong": { kind: "code", wrong: true },
};
