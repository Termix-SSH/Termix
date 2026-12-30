import { credentialFields } from "../providers/types.js";
import type { FeatureContext } from "../../types.js";
import { ExpiringMap } from "../../../utils/expiring-map.js";
import { oneAtATime } from "../../../utils/limiter.js";
import {
  fetchSync,
  loginWithApiKey,
  loginWithPassword,
  loginWithSsoCode,
  newDeviceId,
  refreshAccessToken,
  ssoCodeFrom,
  startSso,
  unlockUserKey,
  VaultLoginError,
  type TokenAnswer,
  type VaultTarget,
} from "./vault-client.js";
import { type VaultSync, type OpenVault } from "./types.js";

/**
 * Each Termix user's own unlocked Bitwarden or Vaultwarden session for a
 * source. The user key is kept in ctx.secrets for that user only, until the
 * session runs out, then the user unlocks again. Access tokens live in memory
 * and are renewed with the refresh token or the user's API key.
 */

export const UNLOCK_TAB = "vault-unlock";

/** Core turns this code into an unlock prompt on connect. */
export class UnlockRequiredError extends Error {
  readonly code = "unlock-required";
  constructor() {
    super(
      "The Bitwarden vault for this login is locked. Unlock it in Secret Sources",
    );
    this.name = "UnlockRequiredError";
  }
}

type UnlockMethod = "sso" | "password" | "apikey";

export interface StoredSession {
  v: 1;
  method: UnlockMethod;
  email: string;
  userKey: string;
  refreshToken: string | null;
  apiKey: { clientId: string; clientSecret: string } | null;
  expiresAt: number;
}

export type UnlockInput =
  | {
      method: "password";
      email: string;
      password: string;
      twoFactor?: { provider: number; code: string };
    }
  | {
      method: "apikey";
      clientId: string;
      clientSecret: string;
      password: string;
    }
  | { method: "sso"; redirect: string; password: string };

export interface SessionSource {
  id: string;
  baseUrl: string;
  /** The source's stored settings, JSON. */
  credential: string;
}

export interface SessionStatus {
  unlocked: boolean;
  email: string | null;
  method: UnlockMethod | null;
  expiresAt: number | null;
}

const DEFAULT_HOURS = 8;
const MAX_HOURS = 24 * 30;
const SYNC_TTL_MS = 30_000;
const SSO_TTL_MS = 10 * 60_000;

/** How long an unlock lasts for a source, from its settings. */
export function sessionHours(credential: string): number {
  const hours = Number(credentialFields(credential).sessionHours);
  if (!Number.isFinite(hours) || hours <= 0) return DEFAULT_HOURS;
  return Math.min(Math.max(hours, 0.25), MAX_HOURS);
}

function ssoIdentifier(credential: string): string {
  return credentialFields(credential).ssoIdentifier?.trim() ?? "";
}

function secretKey(sourceId: string): string {
  return `vault:${sourceId}`;
}

function parseSession(raw: string | null): StoredSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredSession;
    return parsed?.v === 1 && typeof parsed.userKey === "string"
      ? parsed
      : null;
  } catch {
    return null;
  }
}

export function createVaultSessions(ctx: FeatureContext, now = Date.now) {
  const tokens = new ExpiringMap<string>(0);
  const syncs = new ExpiringMap<VaultSync>(SYNC_TTL_MS);
  const sso = new ExpiringMap<{ state: string; verifier: string }>(SSO_TTL_MS);
  ctx.schedule.every(60_000, () => {
    for (const map of [tokens, syncs, sso]) map.sweep(now());
  });
  const slot = (sourceId: string, userId: string) => `${sourceId}:${userId}`;

  /**
   * One change at a time per vault: a refresh token works once, and a lock
   * must not be undone by an open that was still running.
   */
  const inTurn = <T>(sourceId: string, userId: string, job: () => Promise<T>) =>
    oneAtATime(`vault-session:${slot(sourceId, userId)}`, job);

  async function read(
    sourceId: string,
    userId: string,
  ): Promise<StoredSession | null> {
    return parseSession(
      await ctx.asUser(userId, () => ctx.secrets.get(secretKey(sourceId))),
    );
  }

  const isOver = (session: StoredSession | null) =>
    !!session && session.expiresAt <= now();

  async function users(sourceId: string): Promise<string[]> {
    const list = await ctx.kv.get(`sessions:${sourceId}`);
    return Array.isArray(list) ? list.map(String) : [];
  }

  function changeUsers(
    sourceId: string,
    change: (list: string[]) => string[],
  ): Promise<void> {
    return oneAtATime(`vault-users:${sourceId}`, async () => {
      const list = change(await users(sourceId));
      if (list.length > 0) await ctx.kv.set(`sessions:${sourceId}`, list);
      else await ctx.kv.delete(`sessions:${sourceId}`);
    });
  }

  /** Forgets a session. Only inside the vault's turn. */
  async function drop(sourceId: string, userId: string): Promise<void> {
    tokens.delete(slot(sourceId, userId));
    syncs.delete(slot(sourceId, userId));
    sso.delete(slot(sourceId, userId));
    await ctx.asUser(userId, () => ctx.secrets.delete(secretKey(sourceId)));
    await changeUsers(sourceId, (list) => list.filter((id) => id !== userId));
  }

  const clear = (sourceId: string, userId: string): Promise<void> =>
    inTurn(sourceId, userId, () => drop(sourceId, userId));

  async function clearAll(sourceId: string, except?: string): Promise<void> {
    for (const userId of await users(sourceId)) {
      if (userId === except) continue;
      try {
        await clear(sourceId, userId);
      } catch (error) {
        ctx.log.error("Failed to lock a vault", error);
      }
    }
  }

  /** The server ended the session: the person signs in again. */
  async function ended(sourceId: string, userId: string): Promise<never> {
    await drop(sourceId, userId);
    throw new UnlockRequiredError();
  }

  async function deviceId(sourceId: string, userId: string): Promise<string> {
    // One device per user and source, so the server does not see a new
    // device (and mail about it) on every unlock.
    const key = `device:${sourceId}:${userId}`;
    const stored = await ctx.kv.get(key);
    if (typeof stored === "string" && stored) return stored;
    const id = newDeviceId();
    await ctx.kv.set(key, id);
    return id;
  }

  async function accessToken(
    source: SessionSource,
    userId: string,
    session: StoredSession,
    target: VaultTarget,
  ): Promise<string> {
    const cached = tokens.get(slot(source.id, userId), now());
    if (cached) return cached;
    let answer: TokenAnswer;
    try {
      if (session.apiKey) {
        answer = await loginWithApiKey(
          ctx.fetch,
          target,
          await deviceId(source.id, userId),
          session.apiKey.clientId,
          session.apiKey.clientSecret,
        );
      } else if (session.refreshToken) {
        answer = await refreshAccessToken(
          ctx.fetch,
          target,
          session.refreshToken,
        );
      } else {
        return await ended(source.id, userId);
      }
    } catch (error) {
      // A busy or broken server says nothing about the session.
      if (
        error instanceof VaultLoginError &&
        [400, 401, 403].includes(error.status ?? 0)
      ) {
        return ended(source.id, userId);
      }
      throw error;
    }
    if (answer.refreshToken && answer.refreshToken !== session.refreshToken) {
      await write(source.id, userId, {
        ...session,
        refreshToken: answer.refreshToken,
      });
    }
    keepToken(source.id, userId, answer);
    return answer.accessToken;
  }

  /** Until a minute before it runs out. */
  function keepToken(sourceId: string, userId: string, answer: TokenAnswer) {
    tokens.set(slot(sourceId, userId), answer.accessToken, {
      ttlMs: answer.expiresIn * 1000 - 60_000,
      now: now(),
    });
  }

  async function write(
    sourceId: string,
    userId: string,
    session: StoredSession,
  ): Promise<void> {
    await ctx.asUser(userId, () =>
      ctx.secrets.set(secretKey(sourceId), JSON.stringify(session)),
    );
    await changeUsers(sourceId, (list) =>
      list.includes(userId) ? list : [...list, userId],
    );
  }

  async function openNow(
    source: SessionSource,
    userId: string,
    target: VaultTarget,
  ): Promise<OpenVault> {
    const session = await read(source.id, userId);
    if (!session || isOver(session)) return ended(source.id, userId);
    const key = slot(source.id, userId);
    const userKey = Buffer.from(session.userKey, "base64");
    const cached = syncs.get(key, now());
    if (cached) return { sync: cached, userKey };
    const load = async () =>
      fetchSync(
        ctx.fetch,
        target,
        await accessToken(source, userId, session, target),
      );
    const isRefused = (error: unknown) =>
      error instanceof VaultLoginError && error.status === 401;
    const sync = await load().catch((error: unknown) => {
      if (!isRefused(error)) throw error;
      // The kept token may have been ended early. Try once with a new one.
      tokens.delete(key);
      return load().catch((again: unknown) => {
        if (isRefused(again)) return ended(source.id, userId);
        throw again;
      });
    });
    syncs.set(key, sync, { now: now() });
    return { sync, userKey };
  }

  return {
    clear,

    /** Locks a source for everyone, when it is moved or no longer shared. */
    clearAll,

    /** Forgets everything about a deleted source. */
    async forget(sourceId: string): Promise<void> {
      await clearAll(sourceId);
      for (const key of await ctx.kv.list()) {
        if (key.startsWith(`device:${sourceId}:`)) await ctx.kv.delete(key);
      }
    },

    async status(sourceId: string, userId: string): Promise<SessionStatus> {
      let session = await read(sourceId, userId);
      if (isOver(session)) {
        session = null;
        await inTurn(sourceId, userId, async () => {
          // It may have been unlocked again in the meantime.
          if (isOver(await read(sourceId, userId))) {
            await drop(sourceId, userId);
          }
        });
      }
      return {
        unlocked: !!session,
        email: session?.email ?? null,
        method: session?.method ?? null,
        expiresAt: session?.expiresAt ?? null,
      };
    },

    /** The user's vault, synced at most every 30 seconds. */
    open: (source: SessionSource, userId: string, target: VaultTarget) =>
      inTurn(source.id, userId, () => openNow(source, userId, target)),

    /** The address to start an SSO sign in at. */
    startSso(source: SessionSource, userId: string): string {
      const start = startSso(source.baseUrl, ssoIdentifier(source.credential));
      sso.set(
        slot(source.id, userId),
        { state: start.state, verifier: start.verifier },
        { now: now() },
      );
      return start.url;
    },

    async unlock(
      source: SessionSource,
      userId: string,
      target: VaultTarget,
      input: UnlockInput,
    ): Promise<SessionStatus> {
      const device = await deviceId(source.id, userId);
      let answer: TokenAnswer;
      let masterKey: Buffer | undefined;
      if (input.method === "password") {
        ({ answer, masterKey } = await loginWithPassword(
          ctx.fetch,
          target,
          device,
          input.email.trim(),
          input.password,
          input.twoFactor,
        ));
      } else if (input.method === "apikey") {
        answer = await loginWithApiKey(
          ctx.fetch,
          target,
          device,
          input.clientId.trim(),
          input.clientSecret.trim(),
        );
      } else {
        const pending = sso.get(slot(source.id, userId), now());
        if (!pending) {
          throw new VaultLoginError("Start the SSO sign in again");
        }
        const code = ssoCodeFrom(input.redirect, pending.state);
        sso.delete(slot(source.id, userId));
        answer = await loginWithSsoCode(
          ctx.fetch,
          target,
          device,
          code,
          pending.verifier,
        );
      }
      const { userKey, email } = await unlockUserKey(
        answer,
        input.password,
        masterKey,
      );
      const session: StoredSession = {
        v: 1,
        method: input.method,
        email,
        userKey: userKey.toString("base64"),
        refreshToken: answer.refreshToken,
        apiKey:
          input.method === "apikey"
            ? {
                clientId: input.clientId.trim(),
                clientSecret: input.clientSecret.trim(),
              }
            : null,
        expiresAt: now() + sessionHours(source.credential) * 3_600_000,
      };
      await inTurn(source.id, userId, async () => {
        await write(source.id, userId, session);
        syncs.delete(slot(source.id, userId));
        keepToken(source.id, userId, answer);
      });
      return {
        unlocked: true,
        email,
        method: input.method,
        expiresAt: session.expiresAt,
      };
    },
  };
}

export type VaultSessions = ReturnType<typeof createVaultSessions>;
