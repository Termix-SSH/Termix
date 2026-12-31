/**
 * Ties every open socket and event stream to the login session that opened it.
 *
 * A socket outlives the request that authenticated it, so without this a
 * revoked, expired or idle session kept whatever sockets it already had.
 * Revoking closes them at once; a sweep every few seconds catches expiry,
 * idle timeout and anything deleted another way.
 */

import type { Request, Response } from "express";
import {
  createCurrentApiKeyRepository,
  createCurrentSessionRepository,
} from "../database/repositories/factory.js";
import {
  bySession,
  endSocketSession,
  forgetSocket,
  type OpenSocket,
  type SocketBinding,
} from "./open-sockets.js";
import type { AuthenticatedRequest } from "./auth-request.js";
import { getClientIp } from "../http/request-origin.js";
import { endQuietly } from "../utils/end-quietly.js";

const SOCKET_SWEEP_MS = 5_000;
/** How long an API key's carrier session is kept ahead while its socket is open. */
const API_KEY_CARRIER_TTL_MS = 120_000;

interface BoundSocket {
  /** Counts as activity on the session, so an active socket does not idle out. */
  markActive(): void;
  unbind(): void;
}

interface SocketSessionRow {
  id: string;
  userId: string;
  expiresAt: string;
  lastActiveAt: string;
  idleTimeout: number | null;
  restriction: string | null;
}

interface SocketSessionStore {
  findSessions(ids: string[]): Promise<SocketSessionRow[]>;
  touch(id: string, minIntervalMs?: number): Promise<unknown>;
  extend(id: string, expiresAt: string): Promise<unknown>;
  revoke(id: string): Promise<unknown>;
  apiKeyUsable(keyId: string, userId: string): Promise<boolean>;
}

let timer: ReturnType<typeof setInterval> | null = null;
let sweeping: Promise<void> | null = null;
let storeOverride: SocketSessionStore | null = null;

function defaultStore(): SocketSessionStore {
  const sessions = createCurrentSessionRepository();
  return {
    findSessions: (ids) => sessions.findManyByIds(ids),
    touch: (id, minIntervalMs) => sessions.touch(id, undefined, minIntervalMs),
    extend: (id, expiresAt) => sessions.extendExpiry(id, expiresAt),
    revoke: (id) => sessions.revoke(id),
    apiKeyUsable: async (keyId, userId) => {
      const key = await createCurrentApiKeyRepository().findById(keyId);
      return (
        !!key &&
        key.isActive &&
        key.userId === userId &&
        (!key.expiresAt || new Date(key.expiresAt).getTime() > Date.now())
      );
    },
  };
}

function ensureTimer(): void {
  if (timer || bySession.size === 0) return;
  timer = setInterval(() => {
    void sweepSocketSessions().catch(() => {});
  }, SOCKET_SWEEP_MS);
  timer.unref?.();
}

function stopTimerIfIdle(): void {
  if (timer && bySession.size === 0) {
    clearInterval(timer);
    timer = null;
  }
}

export function bindSocket(binding: SocketBinding): BoundSocket {
  const entry: OpenSocket = {
    binding,
    active: false,
    lastBytes: binding.bytesRead?.() ?? 0,
  };
  let set = bySession.get(binding.sessionId);
  if (!set) {
    set = new Set();
    bySession.set(binding.sessionId, set);
  }
  set.add(entry);
  ensureTimer();
  return {
    markActive: () => {
      entry.active = true;
    },
    unbind: () => forgetSocket(entry),
  };
}

/** Stands in for the session of a stream that an API key opened. */
const API_KEY_STREAM = "api-key:";

/** Ends an event stream together with the login or API key that opened it. */
export function bindStream(req: Request, res: Response): void {
  const { sessionId, apiKeyId, ...caller } = req as AuthenticatedRequest;
  // The session belongs to the admin, whoever they act as.
  const userId = caller.actingAdminUserId ?? caller.userId;
  if (!userId || (!sessionId && !apiKeyId)) return;
  const { unbind } = bindSocket({
    sessionId: sessionId ?? `${API_KEY_STREAM}${apiKeyId}`,
    userId,
    apiKeyId,
    address: getClientIp(req),
    close: () => endQuietly(res),
  });
  res.on("close", unbind);
}

export function idleExpired(session: {
  idleTimeout: number | null;
  lastActiveAt: string;
}): boolean {
  if (!session.idleTimeout) return false;
  const idleMs = Date.now() - new Date(session.lastActiveAt).getTime();
  return idleMs > session.idleTimeout * 1000;
}

/** Whether a login still counts, for a ticket that was made with it earlier. */
export async function sessionIsOpen(
  sessionId: string,
  userId: string,
): Promise<boolean> {
  const store = storeOverride ?? defaultStore();
  const row = (await store.findSessions([sessionId])).at(0);
  return (
    !!row &&
    row.userId === userId &&
    !row.restriction &&
    new Date(row.expiresAt).getTime() > Date.now() &&
    !idleExpired(row)
  );
}

const IDLE_ACTIVITY_INTERVAL_MS = 5_000;

/**
 * How often activity is saved. A session with an idle limit is saved more
 * often, or it would end up to a minute before its time.
 */
export function activityIntervalMs(session: {
  idleTimeout: number | null;
}): number | undefined {
  return session.idleTimeout ? IDLE_ACTIVITY_INTERVAL_MS : undefined;
}

async function sweepOnce(): Promise<void> {
  if (bySession.size === 0) {
    stopTimerIfIdle();
    return;
  }
  const store = storeOverride ?? defaultStore();
  const ids = [...bySession.keys()];
  const rows = new Map(
    (await store.findSessions(ids)).map((row) => [row.id, row]),
  );
  const now = Date.now();

  for (const id of ids) {
    const set = bySession.get(id);
    if (!set) continue;
    const entries = [...set];
    if (id.startsWith(API_KEY_STREAM)) {
      const keyId = id.slice(API_KEY_STREAM.length);
      if (!(await store.apiKeyUsable(keyId, entries[0].binding.userId))) {
        endSocketSession(id);
      }
      continue;
    }
    const row = rows.get(id);
    if (
      !row ||
      row.restriction ||
      entries.some((e) => e.binding.userId !== row.userId)
    ) {
      endSocketSession(id);
      continue;
    }

    let active = false;
    for (const entry of entries) {
      const bytes = entry.binding.bytesRead?.() ?? entry.lastBytes;
      if (entry.active || bytes > entry.lastBytes) active = true;
      entry.active = false;
      entry.lastBytes = bytes;
    }

    const keyId = entries.find((e) => e.binding.apiKeyId)?.binding.apiKeyId;
    if (keyId) {
      // An API key has no login of its own: the socket lives as long as the
      // key does, and the carrier session is kept ahead while it is open.
      if (!(await store.apiKeyUsable(keyId, row.userId))) {
        endSocketSession(id);
        continue;
      }
      if (
        new Date(row.expiresAt).getTime() - now <
        API_KEY_CARRIER_TTL_MS / 2
      ) {
        await store.extend(
          id,
          new Date(now + API_KEY_CARRIER_TTL_MS).toISOString(),
        );
      }
      continue;
    }

    if (new Date(row.expiresAt).getTime() < now) {
      endSocketSession(id);
      continue;
    }
    if (active) {
      await store.touch(id, activityIntervalMs(row));
      continue;
    }
    if (idleExpired(row)) {
      endSocketSession(id);
      await store.revoke(id);
    }
  }
}

/** Checks every bound session once. Never runs twice at the same time. */
export function sweepSocketSessions(): Promise<void> {
  if (!sweeping) {
    sweeping = sweepOnce().finally(() => {
      sweeping = null;
    });
  }
  return sweeping;
}

/** Test seams. */
export function setSocketSessionStore(store: SocketSessionStore | null): void {
  storeOverride = store;
}

export function resetSocketSessions(): void {
  bySession.clear();
  stopTimerIfIdle();
  storeOverride = null;
}
