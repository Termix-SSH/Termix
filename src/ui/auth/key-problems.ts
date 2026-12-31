import { webAuthnSupported } from "@/auth/webauthn-browser";

type Translate = (key: string) => string;

/** Why no security key or passkey can work on this page, or null. */
export type KeyProblem = "app" | "insecure" | "unsupported" | "address";

/** Numbers and dots, or an IPv6 address in brackets. */
const IP_ADDRESS = /^(?:\d+(?:\.\d+){3}|\[.*\])$/;

export function keyProblem(): KeyProblem | null {
  // The packaged desktop app's own page, which is no address of a server.
  if (window.location.protocol === "app:") return "app";
  if (window.isSecureContext === false) return "insecure";
  if (!webAuthnSupported()) return "unsupported";
  if (IP_ADDRESS.test(window.location.hostname)) return "address";
  return null;
}

export function keyProblemText(problem: KeyProblem, t: Translate): string {
  return t(`auth.keyProblem.${problem}`);
}

/** What the browser's own error names mean for the person. */
const BROWSER_ERRORS: Record<string, string> = {
  SecurityError: "auth.keyProblem.refused",
  NotAllowedError: "auth.keyProblem.noAnswer",
  InvalidStateError: "auth.keyProblem.known",
  ConstraintError: "auth.keyProblem.cannot",
  NotSupportedError: "auth.keyProblem.cannot",
};

/** The reason a browser prompt failed, or undefined when it names none. */
export function keyErrorText(error: unknown, t: Translate): string | undefined {
  const key = BROWSER_ERRORS[String((error as { name?: unknown })?.name)];
  return key && t(key);
}
