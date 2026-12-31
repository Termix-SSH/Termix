/**
 * Closes connections that outlived the reason they were opened for: the host
 * changed or is gone, its person signed out, or a share ended.
 */
import { onSessionsEnded } from "../auth/session-ended.js";
import { pluginEvents, TOPICS } from "../plugins/events.js";
import { onAccessChanged } from "../rbac/access-changed.js";
import { PermissionManager } from "../rbac/permission-manager.js";
import { coreTimers } from "../schedule/timers.js";
import { jumpChainPool } from "./jump-chain-pool.js";
import {
  connectedHosts,
  endHostConnections,
  endUserConnections,
} from "./open-connections.js";
import { connectionPool } from "./ssh-connection-pool.js";

const ACCESS_CHECK_MS = 30_000;

function hostChanged(payload: unknown): void {
  const { hostId } = (payload ?? {}) as { hostId?: unknown };
  if (typeof hostId !== "number") return;
  connectionPool.retire(
    (scope) => scope.hostId === hostId || scope.jumpHostIds.includes(hostId),
  );
  jumpChainPool.invalidateHost(hostId);
}

// Open sessions end too. The access check can't do it: an admin reaches any id.
function hostDeleted(payload: unknown): void {
  hostChanged(payload);
  endHostConnections((payload as { hostId?: unknown } | null)?.hostId);
}

/** Ends sessions on hosts that are no longer shared with their person. */
export async function endLostAccess(): Promise<number> {
  const permissions = PermissionManager.getInstance();
  let ended = 0;
  for (const [userId, hostIds] of connectedHosts()) {
    const lost = await permissions.hostsWithoutAccess(userId, [...hostIds]);
    for (const hostId of lost) ended += endUserConnections(hostId, userId);
  }
  return ended;
}

let checking: Promise<unknown> | null = null;
let checkAgain = false;

/** One check at a time. A change during one is looked at right after it. */
function checkSoon(): void {
  if (checking) {
    checkAgain = true;
    return;
  }
  checking = endLostAccess()
    .catch(() => {
      // The timer tries again.
    })
    .finally(() => {
      checking = null;
      if (!checkAgain) return;
      checkAgain = false;
      checkSoon();
    });
}

export function startConnectionUpkeep(): void {
  onAccessChanged(checkSoon);
  pluginEvents.on(TOPICS.hostUpdated, hostChanged);
  pluginEvents.on(TOPICS.hostDeleted, hostDeleted);
  onSessionsEnded(({ userId }) =>
    connectionPool.retire((scope) => !userId || scope.userId === userId),
  );
  coreTimers.every(ACCESS_CHECK_MS, endLostAccess, {
    id: "connection-access",
  });
}
