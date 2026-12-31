import type { FeatureLog } from "../types.js";
import type { ShareRepository, ShareRow } from "./repository.js";
import { newToken } from "./secrets.js";
import { ExpiringMap } from "../../utils/expiring-map.js";

/** Who is coming in. A link guest has no account. */
export interface Viewer {
  userId: string | null;
  label: string;
  ipAddress?: string;
  userAgent?: string;
}

/** One viewer the server let into one session. */
export interface ShareVisit {
  readonly shareId: string;
  readonly sessionId: string;
  readonly protocol: string;
  readonly readOnly: boolean;
  readonly viewer: Viewer;
  /**
   * The viewer is connected, and this is how to cut them off. Called at once
   * when the share ended while they were connecting.
   */
  entered(close: () => void): void;
  left(): void;
}

const TICKET_TTL_MS = 60_000;
/** A viewer that never finishes connecting frees its place. */
const CONNECT_MS = 30_000;
const TICK_MS = 1000;
/** Every this many ticks the share, its host and its people are looked up. */
const RECHECK_TICKS = 15;
export const MAX_VIEWERS = 25;

interface OpenVisit {
  share: ShareRow;
  viewer: Viewer;
  startedAt: number;
  close: (() => void) | null;
}

export type Visits = ReturnType<typeof createVisits>;

/**
 * Everyone watching a shared session. A viewer trades a link or a share for a
 * ticket, and the session's socket trades the ticket for a visit. That is the
 * one way in, so ending a share, its expiry and an admin turning sharing off
 * all cut people off from here.
 */
export function createVisits(deps: {
  repository: Pick<ShareRepository, "findActiveById" | "recordJoin">;
  /** Whether the host, the owner and the viewer may still take part. */
  allowed: (share: ShareRow, viewer: Viewer) => Promise<boolean>;
  onJoin: (share: ShareRow, viewer: Viewer) => void;
  log: Pick<FeatureLog, "error">;
}) {
  const tickets = new ExpiringMap<{ shareId: string; viewer: Viewer }>(
    TICKET_TTL_MS,
  );
  const open = new Set<OpenVisit>();
  // Closes the gap between reading a share as active and letting someone in.
  const ended = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let ticks = 0;

  const on = (shareId: string) =>
    [...open].filter((visit) => visit.share.id === shareId);

  const remove = (visit: OpenVisit) => {
    open.delete(visit);
    if (open.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  };

  const cut = (visit: OpenVisit) => {
    if (!open.has(visit)) return;
    remove(visit);
    try {
      visit.close?.();
    } catch (error) {
      deps.log.error("Could not close a shared session viewer", error);
    }
  };

  const expired = (share: ShareRow) =>
    Date.parse(share.expiresAt) <= Date.now();

  async function recheck(): Promise<void> {
    for (const visit of [...open]) {
      const share = await deps.repository.findActiveById(visit.share.id);
      if (!share || !(await deps.allowed(share, visit.viewer))) cut(visit);
    }
  }

  function tick(): void {
    const now = Date.now();
    for (const visit of [...open]) {
      if (expired(visit.share)) cut(visit);
      else if (!visit.close && now - visit.startedAt > CONNECT_MS) cut(visit);
    }
    if (++ticks % RECHECK_TICKS === 0) checkNow();
  }

  function checkNow(): void {
    recheck().catch((error) =>
      deps.log.error("Could not check the shared sessions", error),
    );
  }

  return {
    /** Everyone let in on a share, in the order they came. */
    viewers: (shareId: string): Viewer[] =>
      on(shareId).map((visit) => visit.viewer),

    /** Cuts off whoever may not be there any more, without waiting for the timer. */
    recheck: () => {
      if (open.size > 0) checkNow();
    },

    /** A one time pass for the session's socket. */
    issue(shareId: string, viewer: Viewer): string {
      const ticket = newToken();
      tickets.set(ticket, { shareId, viewer });
      return ticket;
    },

    async admit(ticket: string): Promise<ShareVisit | null> {
      const pass = tickets.take(ticket);
      if (!pass) return null;
      const share = await deps.repository.findActiveById(pass.shareId);
      if (!share || !(await deps.allowed(share, pass.viewer))) return null;
      // Nothing below waits, so a share can't end in between.
      if (ended.has(share.id) || expired(share)) return null;
      if (on(share.id).length >= MAX_VIEWERS) return null;

      const { viewer } = pass;
      const visit: OpenVisit = {
        share,
        viewer,
        startedAt: Date.now(),
        close: null,
      };
      open.add(visit);
      timer ??= setInterval(tick, TICK_MS);
      timer.unref();
      return {
        shareId: share.id,
        sessionId: share.sessionId,
        protocol: share.protocol,
        // Anything but an exact grant only watches.
        readOnly: share.permissionLevel !== "read-write",
        viewer,
        entered(close) {
          if (!open.has(visit)) {
            close();
            return;
          }
          visit.close = close;
          deps.onJoin(share, viewer);
          deps.repository
            .recordJoin(share.id, viewer.userId, viewer.label)
            .catch((error) =>
              deps.log.error("Could not save who joined a share", error),
            );
        },
        left: () => remove(visit),
      };
    },

    /** Cuts off everyone on a share and lets nobody else in. */
    end(shareId: string): void {
      ended.add(shareId);
      for (const visit of on(shareId)) cut(visit);
    },

    closeAll(): void {
      tickets.clear();
      for (const visit of [...open]) cut(visit);
    },
  };
}

let running: Visits | null = null;

export function setRunningVisits(visits: Visits | null): void {
  running = visits;
}

/** What the terminal and remote desktop sockets ask. Null means no. */
export async function admitViewer(ticket: string): Promise<ShareVisit | null> {
  return (await running?.admit(ticket)) ?? null;
}
