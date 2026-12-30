import { awaitSecretResolver } from "./connect/secret-resolver-registry.js";
import { ConnectPolicyError } from "./connect-policy.js";
import { ExpiringMap } from "../utils/expiring-map.js";
import { coreTimers } from "../schedule/timers.js";

/**
 * Expands "<scheme>://..." references ("op://vault/item/field" for 1Password
 * Connect, and so on) in a resolved host's login fields into the actual
 * secrets, resolved by whichever plugin registered that scheme through
 * ctx.credentials.registerSecretResolver.
 *
 * Runs once per host resolution, at the single point where every subsystem
 * gets its plaintext credentials - so terminal, SFTP, Docker, metrics and
 * tunnels all see real secrets without knowing references exist.
 *
 * Host resolution is hot (status polls, fleets), so resolved values are
 * cached briefly in memory; a rotated secret shows up within CACHE_TTL_MS.
 */

const REFERENCE_FIELDS = [
  "username",
  "socks5Username",
  "password",
  "key",
  "keyPassword",
  "sudoPassword",
  "socks5Password",
] as const;

const REFERENCE_PATTERN = /^([a-z][a-z0-9+.-]*):\/\//i;

const CACHE_TTL_MS = 60_000;
const cache = new ExpiringMap<string>(CACHE_TTL_MS);

/** Lookups on their way, so a page of hosts asks the manager once. */
const pending = new Map<string, Promise<string>>();

coreTimers.every(CACHE_TTL_MS, () => cache.sweep());

/** After a vault is locked or a source changed, so nothing old is used. */
export function clearExternalSecretCache(): void {
  cache.clear();
  pending.clear();
}

export function isSecretReference(value: unknown): value is string {
  return typeof value === "string" && REFERENCE_PATTERN.test(value.trim());
}

function referenceScheme(reference: string): string {
  const match = REFERENCE_PATTERN.exec(reference.trim());
  return (match?.[1] ?? "").toLowerCase();
}

type SecretResolver = (userId: string, reference: string) => Promise<string>;

async function defaultResolver(
  userId: string,
  reference: string,
): Promise<string> {
  const scheme = referenceScheme(reference);
  const resolver = await awaitSecretResolver(scheme);
  try {
    return await resolver.resolve(userId, reference);
  } catch (error) {
    // The resolver needs the person to unlock something in its tab first.
    if (
      resolver.unlockTab &&
      (error as { code?: unknown } | null)?.code === "unlock-required"
    ) {
      throw new ConnectPolicyError({
        decision: "request",
        reason: (error as Error).message,
        pluginId: resolver.pluginId,
        requestTab: resolver.unlockTab,
        requestKind: "verify",
      });
    }
    throw error;
  }
}

export async function resolveSecretReference(
  userId: string,
  reference: string,
  deps: {
    resolver?: SecretResolver;
    now?: () => number;
  } = {},
): Promise<string> {
  const now = deps.now ?? Date.now;
  const cacheKey = `${userId}:${reference.trim()}`;
  const cached = cache.get(cacheKey, now());
  if (cached !== undefined) return cached;

  const waiting = pending.get(cacheKey);
  if (waiting) return waiting;
  const lookup = (deps.resolver ?? defaultResolver)(userId, reference);
  pending.set(cacheKey, lookup);
  // Not kept when the cache was cleared while it ran.
  const isCurrent = () => pending.get(cacheKey) === lookup;
  try {
    const value = await lookup;
    if (isCurrent()) cache.set(cacheKey, value, { now: now() });
    return value;
  } finally {
    if (isCurrent()) pending.delete(cacheKey);
  }
}

/** Replaces every reference in the host's login fields, in place. */
export async function resolveExternalSecretRefs(
  host: Record<string, unknown>,
  userId: string,
  deps?: Parameters<typeof resolveSecretReference>[2],
): Promise<void> {
  for (const field of REFERENCE_FIELDS) {
    const value = host[field];
    if (!isSecretReference(value)) continue;
    host[field] = await resolveSecretReference(userId, value, deps);
  }
}
