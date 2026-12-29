import type { SessionLookup } from "../../../features/file-manager/open-session.js";
import type { SSHSession } from "../../../features/file-manager/session.js";

/** Sessions for a route under test. Not owned means someone else opened them. */
export const sessionsOf = (
  sessions: Record<string, SSHSession>,
  owned: () => boolean = () => true,
): SessionLookup => ({
  get: (userId, id) => (userId && owned() ? sessions[String(id)] : undefined),
});
