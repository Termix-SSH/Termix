import type { Client } from "ssh2";
import { sshLogger } from "../logging/logger.js";
import { isClientHealthy } from "./client-health.js";
import { closeClient } from "./close-client.js";

export type JumpHop = { hostId: number };

type JumpChainOpener = (
  jumpHosts: JumpHop[],
  userId: string,
) => Promise<Client | null>;

interface JumpChainPoolOptions {
  /** Idle TTL in milliseconds after refCount drops to zero. Default 120s. */
  idleTtlMs?: number;
}

export interface JumpChainLease {
  readonly key: string;
  readonly client: Client;
  /** Release one reference to the shared chain. Idempotent. */
  release: () => void;
  /** Mark the chain unhealthy, evict it from the pool and close it. Idempotent. */
  invalidate: () => void;
}

interface JumpChainPoolStats {
  size: number;
  inflight: number;
  totalRefs: number;
}

interface PoolEntry {
  key: string;
  hops: JumpHop[];
  client: Client;
  refCount: number;
  lastReleasedAt: number;
  idleTimer: NodeJS.Timeout | null;
  closed: boolean;
  detachListeners: () => void;
}

/** A chain that is still signing in. */
interface Opening {
  entry: Promise<PoolEntry | null>;
  hops: JumpHop[];
  /** Something it goes through changed, so it closes once it is open. */
  outdated: boolean;
}

const DEFAULT_IDLE_TTL_MS = 120_000;

export function buildJumpChainKey(
  userId: string,
  jumpHosts: JumpHop[],
): string {
  return `${userId}:${jumpHosts.map((hop) => hop.hostId).join(">")}`;
}

/**
 * Core-level jump host chain pool shared across background probes and
 * connections. Deduplicates concurrent chain opens (singleflight), tracks
 * active references, and closes idle chains after a configurable TTL.
 */
export class JumpChainPool {
  private readonly entries = new Map<string, PoolEntry>();
  private readonly inflight = new Map<string, Opening>();
  private readonly idleTtlMs: number;
  private destroyed = false;

  constructor(
    private readonly open: JumpChainOpener,
    options: JumpChainPoolOptions = {},
  ) {
    this.idleTtlMs = Math.max(0, options.idleTtlMs ?? DEFAULT_IDLE_TTL_MS);
  }

  async acquire(
    jumpHosts: JumpHop[],
    userId: string,
  ): Promise<JumpChainLease | null> {
    if (this.destroyed) {
      throw new Error("JumpChainPool destroyed");
    }
    if (!jumpHosts || jumpHosts.length === 0) {
      return null;
    }

    const key = buildJumpChainKey(userId, jumpHosts);
    const existing = this.entries.get(key);
    if (existing) {
      if (!existing.closed && isClientHealthy(existing.client)) {
        return this.checkout(existing);
      }
      this.evictEntry(existing, true);
    }

    const opening =
      this.inflight.get(key) ?? this.openEntry(key, jumpHosts, userId);
    const entry = await opening.entry;
    if (this.destroyed) {
      throw new Error("JumpChainPool destroyed");
    }
    if (
      !entry ||
      entry.closed ||
      this.entries.get(key) !== entry ||
      !isClientHealthy(entry.client)
    ) {
      return null;
    }

    return this.checkout(entry);
  }

  /** A chain that is open already. Never signs in anywhere. */
  acquireOpen(jumpHosts: JumpHop[], userId: string): JumpChainLease | null {
    const entry = this.entries.get(buildJumpChainKey(userId, jumpHosts));
    return entry && !entry.closed && isClientHealthy(entry.client)
      ? this.checkout(entry)
      : null;
  }

  /** Closes every chain through this host, after it changed or went away. */
  invalidateHost(hostId: number): void {
    const chains = [...this.entries, ...this.inflight];
    for (const [key, { hops }] of chains) {
      if (hops.some((hop) => hop.hostId === hostId)) this.invalidateKey(key);
    }
  }

  destroy(): void {
    this.destroyed = true;
    for (const key of [...this.entries.keys(), ...this.inflight.keys()]) {
      this.invalidateKey(key);
    }
  }

  private invalidateKey(key: string): void {
    const opening = this.inflight.get(key);
    if (opening) opening.outdated = true;
    this.inflight.delete(key);
    const entry = this.entries.get(key);
    if (entry) this.evictEntry(entry, true);
  }

  getStats(): JumpChainPoolStats {
    let totalRefs = 0;
    for (const entry of this.entries.values()) {
      totalRefs += entry.refCount;
    }
    return {
      size: this.entries.size,
      inflight: this.inflight.size,
      totalRefs,
    };
  }

  private checkout(entry: PoolEntry): JumpChainLease {
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
    entry.refCount += 1;

    let released = false;
    return {
      key: entry.key,
      client: entry.client,
      release: () => {
        if (released) return;
        released = true;
        if (entry.refCount > 0) {
          entry.refCount -= 1;
        }
        if (entry.refCount === 0 && !entry.closed) {
          entry.lastReleasedAt = Date.now();
          this.scheduleIdleEviction(entry);
        }
      },
      invalidate: () => {
        if (!released) {
          released = true;
          if (entry.refCount > 0) {
            entry.refCount -= 1;
          }
        }
        this.evictEntry(entry, true);
      },
    };
  }

  private openEntry(key: string, hops: JumpHop[], userId: string): Opening {
    const opening: Opening = {
      entry: this.open(hops, userId)
        .then((client) => this.addEntry(key, client, opening))
        .finally(() => {
          if (this.inflight.get(key) === opening) this.inflight.delete(key);
        }),
      hops,
      outdated: false,
    };
    this.inflight.set(key, opening);
    return opening;
  }

  private addEntry(
    key: string,
    client: Client | null,
    opening: Opening,
  ): PoolEntry | null {
    if (!client) return null;
    if (this.destroyed || opening.outdated || !isClientHealthy(client)) {
      closeClient(client);
      return null;
    }

    const entry: PoolEntry = {
      key,
      hops: opening.hops,
      client,
      refCount: 0,
      lastReleasedAt: Date.now(),
      idleTimer: null,
      closed: false,
      detachListeners: () => {},
    };

    const onDrop = () => {
      this.evictEntry(entry, false);
    };
    client.once("close", onDrop);
    client.once("error", onDrop);
    entry.detachListeners = () => {
      client.off("close", onDrop);
      client.off("error", onDrop);
    };

    const previous = this.entries.get(key);
    if (previous && previous !== entry) {
      this.evictEntry(previous, true);
    }
    this.entries.set(key, entry);
    return entry;
  }

  private scheduleIdleEviction(entry: PoolEntry): void {
    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    entry.idleTimer = setTimeout(() => {
      entry.idleTimer = null;
      if (entry.refCount === 0 && !entry.closed) {
        sshLogger.debug("Evicting idle jump host chain from pool", {
          operation: "jump_pool_idle_evict",
          jumpKey: entry.key,
        });
        this.evictEntry(entry, true);
      }
    }, this.idleTtlMs);
    entry.idleTimer.unref?.();
  }

  private evictEntry(entry: PoolEntry, endIt: boolean): void {
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
    if (this.entries.get(entry.key) === entry) {
      this.entries.delete(entry.key);
    }
    if (entry.closed) return;
    entry.closed = true;
    entry.detachListeners();
    if (endIt) closeClient(entry.client);
  }
}

/** Shared core jump host chain pool using createJumpHostChain. */
export const jumpChainPool = new JumpChainPool(async (jumpHosts, userId) => {
  const { createJumpHostChain } = await import("./jump-host-chain.js");
  return createJumpHostChain(jumpHosts, userId);
});
