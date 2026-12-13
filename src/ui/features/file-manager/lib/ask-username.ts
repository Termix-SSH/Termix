import { asksForUsername } from "@/lib/ask-username";

export {
  recentUsernames,
  rememberUsername,
  validUsername,
} from "@/lib/ask-username";

// The name typed for each file manager session this page load.
const asked = new Map<string, string>();

export function setAskedUsername(sessionId: string, username: string): void {
  asked.set(sessionId, username);
}

/** The username to send: the typed one when the host asks, else its own. */
export function usernameFor(sessionId: string, username: string): string {
  return asksForUsername(username)
    ? (asked.get(sessionId) ?? username)
    : username;
}

export function needsUsername(sessionId: string, username: unknown): boolean {
  return asksForUsername(username) && !asked.has(sessionId);
}
