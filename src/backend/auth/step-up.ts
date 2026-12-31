/**
 * When each signed in user last proved a second factor, for rules that ask
 * again before something sensitive. Connecting to a host asks per user, since
 * the SSH path has no session id. Everything else asks for the session that
 * proved it. Kept in memory: a restart only means proving it once more.
 */

const verified = new Map<string, number>();
const sessions = new Map<string, { sessionId: string; at: number }>();

export function recordStepUp(
  userId: string,
  sessionId?: string,
  now = Date.now(),
): void {
  verified.set(userId, now);
  if (sessionId) sessions.set(userId, { sessionId, at: now });
}

/** When this session itself last proved it. */
export function sessionStepUpAt(
  userId: string,
  sessionId: string | undefined,
): number | null {
  const last = sessions.get(userId);
  return last && last.sessionId === sessionId ? last.at : null;
}

export function stepUpAt(userId: string): number | null {
  return verified.get(userId) ?? null;
}

export function clearStepUp(userId: string): void {
  verified.delete(userId);
  sessions.delete(userId);
}
