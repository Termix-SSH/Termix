/**
 * The sockets open right now, by the login session that opened them. Ending
 * a session, account or API key closes theirs at once.
 */

export interface SocketBinding {
  sessionId: string;
  userId: string;
  /** Set when an API key opened the socket through a carrier session. */
  apiKeyId?: string;
  /** Where the socket came from. */
  address?: string;
  close(): void;
  /** Bytes read so far, for sockets whose frames core never sees. */
  bytesRead?(): number;
}

export interface OpenSocket {
  binding: SocketBinding;
  active: boolean;
  lastBytes: number;
}

export const bySession = new Map<string, Set<OpenSocket>>();

function closeEntry(entry: OpenSocket): void {
  try {
    entry.binding.close();
  } catch {
    // Already gone.
  }
}

export function forgetSocket(entry: OpenSocket): void {
  const set = bySession.get(entry.binding.sessionId);
  if (!set) return;
  set.delete(entry);
  if (set.size === 0) bySession.delete(entry.binding.sessionId);
}

/** Closes every socket a session opened. */
export function endSocketSession(sessionId: string): void {
  const set = bySession.get(sessionId);
  if (!set) return;
  bySession.delete(sessionId);
  for (const entry of set) closeEntry(entry);
}

/** Closes every socket a user's sessions opened, but the one kept. */
export function endUserSocketSessions(
  userId: string,
  exceptSessionId?: string,
): void {
  for (const [sessionId, set] of [...bySession]) {
    if (sessionId === exceptSessionId) continue;
    if ([...set].some((entry) => entry.binding.userId === userId)) {
      endSocketSession(sessionId);
    }
  }
}

/** Closes every socket the test picks. */
export function endSocketsWhere(
  test: (binding: SocketBinding) => boolean,
): void {
  const picked = [...bySession.values()]
    .flatMap((set) => [...set])
    .filter((entry) => test(entry.binding));
  for (const entry of picked) {
    forgetSocket(entry);
    closeEntry(entry);
  }
}

/** Closes the sockets an API key opened. */
export function endApiKeySockets(keyId: string): void {
  for (const [sessionId, set] of [...bySession]) {
    if ([...set].some((entry) => entry.binding.apiKeyId === keyId)) {
      endSocketSession(sessionId);
    }
  }
}
