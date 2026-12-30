/**
 * Connections core holds open to each host, so a connect policy can end
 * them when its answer changes (a grant ran out, the host went to sleep), and
 * so a share that ended takes its open sessions along. Fed by every client the
 * connect pipeline prepares, the transport socket a sandboxed plugin's own
 * client runs over, and the SSH relay.
 *
 * A per host generation covers the race with a connection still in its
 * handshake: one that started before a disconnect ends itself once ready.
 */

interface OpenConnection {
  end: () => void;
  /** Who it runs as, when known. */
  userId?: string;
}

const open = new Map<number, Set<OpenConnection>>();
const generations = new Map<number, number>();

function validId(hostId: unknown): hostId is number {
  return (
    typeof hostId === "number" && Number.isSafeInteger(hostId) && hostId > 0
  );
}

/** The generation a connection started in; compare it once it is ready. */
export function connectionGeneration(hostId: unknown): number {
  return validId(hostId) ? (generations.get(hostId) ?? 0) : 0;
}

/** True when a disconnect ran after `generation` was read. */
export function cutSince(hostId: unknown, generation: number): boolean {
  return connectionGeneration(hostId) !== generation;
}

/**
 * Tracks an open connection. `end` closes it. Returns the function that
 * stops tracking, called from the connection's own close.
 */
export function trackConnection(
  hostId: unknown,
  end: () => void,
  userId?: string,
): () => void {
  if (!validId(hostId)) return () => {};
  const connection: OpenConnection = { end, userId };
  let set = open.get(hostId);
  if (!set) {
    set = new Set();
    open.set(hostId, set);
  }
  set.add(connection);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const current = open.get(hostId);
    current?.delete(connection);
    if (current && current.size === 0) open.delete(hostId);
  };
}

/** Ends every tracked connection to the host. Resolves to how many. */
export function endHostConnections(hostId: unknown): number {
  if (!validId(hostId)) return 0;
  generations.set(hostId, (generations.get(hostId) ?? 0) + 1);
  const set = open.get(hostId);
  open.delete(hostId);
  return set ? endAll(set) : 0;
}

function endAll(connections: Iterable<OpenConnection>): number {
  let count = 0;
  for (const { end } of connections) {
    try {
      end();
      count += 1;
    } catch {
      // Already closed.
    }
  }
  return count;
}

/** The hosts each person is connected to. */
export function connectedHosts(): Map<string, Set<number>> {
  const byUser = new Map<string, Set<number>>();
  for (const [hostId, connections] of open) {
    for (const { userId } of connections) {
      if (!userId) continue;
      const hosts = byUser.get(userId) ?? new Set();
      byUser.set(userId, hosts.add(hostId));
    }
  }
  return byUser;
}

/** Ends one person's connections to a host. Resolves to how many. */
export function endUserConnections(hostId: number, userId: string): number {
  const theirs = [...(open.get(hostId) ?? [])].filter(
    (connection) => connection.userId === userId,
  );
  return endAll(theirs);
}

export function openConnectionCount(hostId: number): number {
  return open.get(hostId)?.size ?? 0;
}

/** Test seam. */
export function resetOpenConnections(): void {
  open.clear();
  generations.clear();
}
