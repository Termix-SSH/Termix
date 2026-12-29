import type { SshAuthOutcome } from "./types.js";

export type LoginPrompt =
  | { status: "passphrase_required" }
  | { status: "auth_required"; reason: "missing_secret" };

/** The prompt the client can show to fix this, for HTTP connects. */
export function loginPromptFor(outcome: SshAuthOutcome): LoginPrompt | null {
  if (outcome.status !== "error") return null;
  if (outcome.code === "passphrase-required") {
    return { status: "passphrase_required" };
  }
  return outcome.askable
    ? { status: "auth_required", reason: "missing_secret" }
    : null;
}
