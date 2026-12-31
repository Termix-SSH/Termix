import { randomBytes } from "node:crypto";
import { bindSocket } from "../../auth/socket-sessions.js";
import { trackConnection } from "../../hosts/open-connections.js";

/**
 * Launch tickets for pages Termix proxies. A proxied page has no Termix login
 * (see headers.ts), so the ticket in its path is what lets it in. One launch
 * makes one ticket, for one person and one target, and it ends with the login
 * that asked for it.
 */

/** The page has to be opened this soon after the launch. */
const OPEN_WITHIN_MS = 60_000;
/** How long a ticket stays good after its last request, with no socket open. */
const IDLE_MS = 15 * 60_000;
const MAX_MS = 12 * 60 * 60_000;
/** An API key has no login to end the ticket with, so it gets less time. */
const MAX_WITHOUT_SESSION_MS = 60 * 60_000;
const SWEEP_MS = 30_000;

export interface PageOwner {
  userId: string;
  /** The login the launch came from. */
  sessionId?: string;
}

/** What a launch opened, on one saved host. */
export interface PageTarget {
  hostId: number;
}

export interface PageTicket<T> {
  readonly id: string;
  readonly userId: string;
  readonly target: T;
}

interface Entry<T> {
  ticket: PageTicket<T>;
  sessionId?: string;
  idleAt: number;
  endsAt: number;
  sockets: Set<() => void>;
  login: { markActive(): void; unbind(): void } | null;
}

/** An open socket's hold on its ticket. */
interface TicketHold {
  active(): void;
  release(): void;
}

export interface PageTickets<T> {
  issue(owner: PageOwner, target: T): PageTicket<T>;
  /** A good ticket this same login already has, so a reload keeps its state. */
  find(owner: PageOwner, match: (target: T) => boolean): PageTicket<T> | null;
  /** The ticket with this id while it is good, and keeps it good. */
  use(id: string): PageTicket<T> | null;
  /** Keeps the ticket good while a socket is open. close runs when it ends. */
  hold(id: string, close: () => void): TicketHold | null;
  end(id: string): void;
  endAll(): void;
}

export function createPageTickets<T extends PageTarget>(
  options: { now?: () => number; bind?: typeof bindSocket } = {},
): PageTickets<T> {
  const now = options.now ?? Date.now;
  const bind = options.bind ?? bindSocket;
  const entries = new Map<string, Entry<T>>();
  let timer: ReturnType<typeof setInterval> | null = null;

  const end = (id: string) => {
    const entry = entries.get(id);
    if (!entry) return;
    entries.delete(id);
    entry.login?.unbind();
    for (const close of entry.sockets) close();
    entry.sockets.clear();
    if (entries.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };

  const live = (id: string): Entry<T> | null => {
    const entry = entries.get(id);
    if (!entry) return null;
    const idle = entry.sockets.size === 0 && now() >= entry.idleAt;
    if (!idle && now() < entry.endsAt) return entry;
    end(id);
    return null;
  };

  const touch = (entry: Entry<T>) => {
    entry.idleAt = now() + IDLE_MS;
    entry.login?.markActive();
  };

  return {
    issue(owner, target) {
      const id = randomBytes(24).toString("base64url");
      const ticket = { id, userId: owner.userId, target };
      entries.set(id, {
        ticket,
        sessionId: owner.sessionId,
        idleAt: now() + OPEN_WITHIN_MS,
        endsAt: now() + (owner.sessionId ? MAX_MS : MAX_WITHOUT_SESSION_MS),
        sockets: new Set(),
        login: owner.sessionId
          ? bind({
              sessionId: owner.sessionId,
              userId: owner.userId,
              close: () => end(id),
            })
          : null,
      });
      if (!timer) {
        timer = setInterval(() => {
          for (const key of [...entries.keys()]) live(key);
        }, SWEEP_MS);
        timer.unref?.();
      }
      return ticket;
    },

    find(owner, match) {
      if (!owner.sessionId) return null;
      for (const [id, { ticket, sessionId }] of [...entries]) {
        if (ticket.userId !== owner.userId) continue;
        if (sessionId !== owner.sessionId || !match(ticket.target)) continue;
        const entry = live(id);
        if (!entry) continue;
        touch(entry);
        return entry.ticket;
      }
      return null;
    },

    use(id) {
      const entry = live(id);
      if (!entry) return null;
      touch(entry);
      return entry.ticket;
    },

    hold(id, close) {
      const entry = live(id);
      if (!entry) return null;
      entry.sockets.add(close);
      const { target, userId } = entry.ticket;
      // Ends with the share it came from, like any connection to the host.
      const untrack = trackConnection(target.hostId, close, userId);
      return {
        active: () => entry.login?.markActive(),
        release: () => {
          untrack();
          if (entry.sockets.delete(close)) touch(entry);
        },
      };
    },

    end,
    endAll() {
      for (const id of [...entries.keys()]) end(id);
    },
  };
}
