/**
 * Open sessions by who opened them and the id they picked. Clients name a
 * session after its host, so two people on a shared host use the same id.
 */
export class OwnedSessions<T extends { userId?: string }> {
  private readonly byKey = new Map<string, T>();

  private static key = (userId: string, id: unknown) =>
    JSON.stringify([userId, String(id ?? "")]);

  /** Only ever a session of this user. */
  get(userId: string | null | undefined, id: unknown): T | undefined {
    return userId ? this.byKey.get(OwnedSessions.key(userId, id)) : undefined;
  }

  set(id: string, session: T & { userId: string }): void {
    this.byKey.set(OwnedSessions.key(session.userId, id), session);
  }

  /** Forgets this very session, never one that took its place. */
  drop(session: T): void {
    for (const [key, held] of this.byKey)
      if (held === session) this.byKey.delete(key);
  }

  /** A copy, so sessions can be dropped while going through it. */
  all(): T[] {
    return [...this.byKey.values()];
  }

  get size(): number {
    return this.byKey.size;
  }
}
