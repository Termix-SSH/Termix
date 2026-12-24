/**
 * Says when a sign in ended by a sign out or a revoke, not by running out,
 * so whatever was set up from it can go too.
 */

export interface EndedSessions {
  /** Whose; absent when everyone was signed out. */
  userId?: string;
  /** The one that ended. */
  sessionId?: string;
  /** With no sessionId every one ended but this. */
  except?: string;
}

type Listener = (ended: EndedSessions) => void;

const listeners = new Set<Listener>();

export function onSessionsEnded(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function sessionsEnded(ended: EndedSessions): void {
  for (const listener of listeners) {
    try {
      listener(ended);
    } catch {
      // Ending the session matters more than what listens.
    }
  }
}
