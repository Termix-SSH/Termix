import type { SSHSession } from "./session.js";
import { hostKeyOf } from "./upload-store.js";

type Cleanup = (session: SSHSession) => Promise<unknown>;

const MAX_PER_LOGIN = 200;
const waiting = new Map<string, Cleanup[]>();

const keyOf = (session: SSHSession) =>
  `${session.userId}:${hostKeyOf(session)}`;

/**
 * Removes a temporary file. When the connection is gone it waits for the next
 * time this person opens the host.
 */
export async function cleanUp(
  session: SSHSession,
  work: Cleanup,
): Promise<void> {
  try {
    await work(session);
  } catch {
    if (session.isConnected) return;
    const list = waiting.get(keyOf(session)) ?? [];
    if (list.length < MAX_PER_LOGIN) list.push(work);
    waiting.set(keyOf(session), list);
  }
}

/** Does what a lost connection left undone. */
export async function cleanLeftovers(session: SSHSession): Promise<void> {
  const list = waiting.get(keyOf(session));
  waiting.delete(keyOf(session));
  for (const work of list ?? []) await cleanUp(session, work);
}
