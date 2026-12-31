import { Client } from "ssh2";
import { sshLogger } from "../logging/logger.js";
import { isClientHealthy } from "./client-health.js";
import { closeClient } from "./close-client.js";
import { queueSessions } from "./session-queue.js";

interface PooledConnection {
  client: Client;
  lastUsed: number;
  activeChannels: number;
  /** Hands out no new channels; ends once its last channel is released. */
  retired?: boolean;
}

interface ConnectionWaiter {
  resolve: (client: Client) => void;
  reject: (error: Error) => void;
  factory: () => Promise<Client>;
  timer: NodeJS.Timeout;
}

/** A connection that is still signing in. */
interface PendingConnection {
  /** Set when it stopped being good for new callers meanwhile. */
  outcome?: "retire" | "cancel";
}

/** Whose connections a key holds and what they go through. */
export interface PoolScope {
  owner: string;
  pool: string;
  userId: string;
  hostId: number;
  jumpHostIds: number[];
}

/** Everything the pool holds for one key. Gone as soon as it is empty. */
interface KeyPool {
  key: string;
  scope: PoolScope | null;
  connections: PooledConnection[];
  waiters: ConnectionWaiter[];
  pending: Set<PendingConnection>;
}

type PoolFilter = (scope: PoolScope) => boolean;

interface SSHConnectionPoolOptions {
  maxConnectionsPerHost?: number;
  maxChannelsPerConnection?: number;
  /** How many unused connections stay open over all hosts. */
  maxIdle?: number;
  maxWaitMs?: number;
  idleMaxAgeMs?: number;
  cleanupIntervalMs?: number;
}

const DEFAULT_MAX_CONNECTIONS_PER_HOST = 3;
// sshd allows 10 sessions per connection by default and one caller may open
// two (exec plus sftp), so stay well under it.
const DEFAULT_MAX_CHANNELS_PER_CONNECTION = 4;
const DEFAULT_MAX_IDLE = 256;
const DEFAULT_MAX_WAIT_MS = 30_000;
const IDLE_MAX_AGE_MS = 10 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 2 * 60 * 1000;

export class SSHConnectionPool {
  private readonly keys = new Map<string, KeyPool>();
  private destroyed = false;
  private readonly maxConnectionsPerHost: number;
  private readonly maxChannelsPerConnection: number;
  private readonly maxIdle: number;
  private readonly maxWaitMs: number;
  private readonly idleMaxAgeMs: number;
  private readonly cleanupInterval: NodeJS.Timeout;

  constructor(options: SSHConnectionPoolOptions = {}) {
    this.maxConnectionsPerHost = Math.max(
      1,
      options.maxConnectionsPerHost ?? DEFAULT_MAX_CONNECTIONS_PER_HOST,
    );
    this.maxChannelsPerConnection = Math.max(
      1,
      options.maxChannelsPerConnection ?? DEFAULT_MAX_CHANNELS_PER_CONNECTION,
    );
    this.maxIdle = Math.max(0, options.maxIdle ?? DEFAULT_MAX_IDLE);
    this.maxWaitMs = Math.max(1, options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS);
    this.idleMaxAgeMs = Math.max(0, options.idleMaxAgeMs ?? IDLE_MAX_AGE_MS);
    this.cleanupInterval = setInterval(
      () => this.cleanup(),
      Math.max(1, options.cleanupIntervalMs ?? CLEANUP_INTERVAL_MS),
    );
    this.cleanupInterval.unref();
  }

  async getConnection(
    key: string,
    factory: () => Promise<Client>,
    scope: PoolScope | null = null,
  ): Promise<Client> {
    if (this.destroyed) {
      throw new Error("SSH connection pool destroyed");
    }
    let pool = this.keys.get(key);
    if (!pool) {
      pool = { key, scope, connections: [], waiters: [], pending: new Set() };
      this.keys.set(key, pool);
    }
    const free = this.takeFree(pool);
    if (free) return free;
    if (this.hasCapacity(pool)) return this.open(pool, factory);
    return this.enqueue(pool, factory);
  }

  releaseConnection(key: string, client: Client): void {
    const pool = this.keys.get(key);
    const pooled = pool?.connections.find((conn) => conn.client === client);
    if (!pool || !pooled) return;

    if (pooled.activeChannels > 0) pooled.activeChannels -= 1;
    const unused = pooled.activeChannels === 0;
    if (!isClientHealthy(client) || (pooled.retired && unused)) {
      this.end(pool, pooled);
      return;
    }
    if (unused) pooled.lastUsed = Date.now();
    this.wakeWaiters(pool);
    if (pooled.activeChannels === 0) this.trimIdle();
  }

  /**
   * A caller hit a transport error. The connection takes no new channels and
   * ends once the others sharing it are done, or now if it is already dead.
   */
  discardConnection(key: string, client: Client): void {
    const pool = this.keys.get(key);
    const pooled = pool?.connections.find((conn) => conn.client === client);
    if (!pool || !pooled) {
      closeClient(client);
      return;
    }
    if (pooled.activeChannels > 0) pooled.activeChannels -= 1;
    pooled.retired = true;
    if (pooled.activeChannels === 0 || !isClientHealthy(client)) {
      this.end(pool, pooled);
      return;
    }
    this.wakeWaiters(pool);
  }

  /** Ends these connections now, also the ones in use. */
  clear(filter: PoolFilter): void {
    this.clearPools(this.matching(filter));
  }

  /** Nobody gets these again. Unused ones end now, the rest when done. */
  retire(filter: PoolFilter): void {
    for (const pool of this.matching(filter)) {
      for (const pending of pool.pending) pending.outcome ??= "retire";
      for (const conn of [...pool.connections]) {
        conn.retired = true;
        if (conn.activeChannels === 0) this.end(pool, conn);
      }
      this.wakeWaiters(pool);
    }
  }

  stats(): { keys: number; connections: number; waiting: number } {
    let connections = 0;
    let waiting = 0;
    for (const pool of this.keys.values()) {
      connections += pool.connections.length;
      waiting += pool.waiters.length;
    }
    return { keys: this.keys.size, connections, waiting };
  }

  destroy(): void {
    this.destroyed = true;
    clearInterval(this.cleanupInterval);
    this.clearPools([...this.keys.values()]);
  }

  private matching(filter: PoolFilter): KeyPool[] {
    return [...this.keys.values()].filter(
      (pool) => pool.scope && filter(pool.scope),
    );
  }

  private clearPools(pools: KeyPool[]): void {
    for (const pool of pools) {
      for (const pending of pool.pending) pending.outcome = "cancel";
      for (const conn of pool.connections.splice(0)) closeClient(conn.client);
      for (const waiter of pool.waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(this.clearedError(pool));
      }
      this.forgetIfEmpty(pool);
    }
  }

  private clearedError(pool: KeyPool): Error {
    return new Error(`SSH connection pool cleared for ${pool.key}`);
  }

  private forgetIfEmpty(pool: KeyPool): void {
    if (
      pool.connections.length === 0 &&
      pool.waiters.length === 0 &&
      pool.pending.size === 0 &&
      this.keys.get(pool.key) === pool
    ) {
      this.keys.delete(pool.key);
    }
  }

  private hasCapacity(pool: KeyPool): boolean {
    const usable = pool.connections.filter((conn) => !conn.retired).length;
    const coming = [...pool.pending].filter((entry) => !entry.outcome).length;
    return usable + coming < this.maxConnectionsPerHost;
  }

  /** A channel on the least busy connection. Drops the dead ones it meets. */
  private takeFree(pool: KeyPool): Client | null {
    let best: PooledConnection | null = null;
    for (const conn of [...pool.connections]) {
      if (!isClientHealthy(conn.client)) {
        sshLogger.warn("Removing unhealthy connection from pool", {
          operation: "pool_remove_dead",
          hostKey: pool.key,
        });
        this.remove(pool, conn);
        closeClient(conn.client);
        continue;
      }
      if (
        !conn.retired &&
        conn.activeChannels < this.maxChannelsPerConnection &&
        (!best || conn.activeChannels < best.activeChannels)
      ) {
        best = conn;
      }
    }
    if (!best) return null;
    best.activeChannels += 1;
    best.lastUsed = Date.now();
    return best.client;
  }

  private async open(
    pool: KeyPool,
    factory: () => Promise<Client>,
  ): Promise<Client> {
    const pending: PendingConnection = {};
    pool.pending.add(pending);
    try {
      const client = await factory();
      if (this.destroyed || pending.outcome === "cancel") {
        closeClient(client);
        throw this.clearedError(pool);
      }
      const conn: PooledConnection = {
        client,
        lastUsed: Date.now(),
        activeChannels: 1,
        retired: pending.outcome === "retire",
      };
      pool.connections.push(conn);
      queueSessions(client);
      const gone = () => {
        this.remove(pool, conn);
        this.wakeWaiters(pool);
        this.forgetIfEmpty(pool);
      };
      client.on("end", gone);
      client.on("close", gone);
      return client;
    } finally {
      pool.pending.delete(pending);
      this.wakeWaiters(pool);
      this.forgetIfEmpty(pool);
    }
  }

  private enqueue(
    pool: KeyPool,
    factory: () => Promise<Client>,
  ): Promise<Client> {
    return new Promise<Client>((resolve, reject) => {
      const timer = setTimeout(() => {
        pool.waiters = pool.waiters.filter((other) => other !== waiter);
        this.forgetIfEmpty(pool);
        sshLogger.warn("Connection pool wait timeout", {
          operation: "pool_wait_timeout",
          hostKey: pool.key,
          maxWaitMs: this.maxWaitMs,
        });
        reject(
          new Error(
            `SSH connection pool wait timed out after ${this.maxWaitMs}ms (${pool.key})`,
          ),
        );
      }, this.maxWaitMs);
      const waiter: ConnectionWaiter = { resolve, reject, factory, timer };
      pool.waiters.push(waiter);
    });
  }

  /** Hand free channel slots (or new connection slots) to queued waiters. */
  private wakeWaiters(pool: KeyPool): void {
    for (;;) {
      const [waiter] = pool.waiters;
      if (!waiter) return;
      const client = this.takeFree(pool);
      if (!client && !this.hasCapacity(pool)) return;
      pool.waiters.shift();
      clearTimeout(waiter.timer);
      if (client) waiter.resolve(client);
      else this.open(pool, waiter.factory).then(waiter.resolve, waiter.reject);
    }
  }

  private remove(pool: KeyPool, conn: PooledConnection): void {
    pool.connections = pool.connections.filter((other) => other !== conn);
  }

  private end(pool: KeyPool, conn: PooledConnection): void {
    this.remove(pool, conn);
    closeClient(conn.client);
    this.wakeWaiters(pool);
    this.forgetIfEmpty(pool);
  }

  /** Too many unused connections: the ones unused the longest go. */
  private trimIdle(): void {
    const idle: Array<{ pool: KeyPool; conn: PooledConnection }> = [];
    for (const pool of this.keys.values()) {
      for (const conn of pool.connections) {
        if (conn.activeChannels === 0) idle.push({ pool, conn });
      }
    }
    if (idle.length <= this.maxIdle) return;
    idle.sort((a, b) => a.conn.lastUsed - b.conn.lastUsed);
    for (const { pool, conn } of idle.slice(0, idle.length - this.maxIdle)) {
      this.end(pool, conn);
    }
  }

  private cleanup(): void {
    const oldest = Date.now() - this.idleMaxAgeMs;
    for (const pool of [...this.keys.values()]) {
      for (const conn of [...pool.connections]) {
        const expired = conn.activeChannels === 0 && conn.lastUsed < oldest;
        if (expired || !isClientHealthy(conn.client)) this.end(pool, conn);
      }
    }
  }
}

export const connectionPool = new SSHConnectionPool();

const TRANSPORT_ERROR_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ECONNABORTED",
  "EPIPE",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTCONN",
  "ERR_SOCKET_CLOSED",
  "EAI_AGAIN",
]);

const TRANSPORT_ERROR_LEVELS = new Set([
  "client-socket",
  "client-timeout",
  "client-ssh",
  "protocol",
]);

const TRANSPORT_ERROR_MESSAGE_RE =
  /\b(timed?\s*out|timeout|econnreset|epipe|econnrefused|etimedout|socket\s+(closed|ended|hang\s+up)|connection\s+(closed|lost|reset|ended|timed?\s*out|terminated)|not\s+connected|channel\s+open\s+failure|keepalive\s+timeout)\b/i;

function isTransportError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as {
    code?: unknown;
    level?: unknown;
    name?: unknown;
    message?: unknown;
  };
  if (typeof err.code === "string" && TRANSPORT_ERROR_CODES.has(err.code)) {
    return true;
  }
  if (typeof err.level === "string" && TRANSPORT_ERROR_LEVELS.has(err.level)) {
    return true;
  }
  if (err.name === "TimeoutError" || err.name === "AbortError") {
    return true;
  }
  if (
    typeof err.message === "string" &&
    TRANSPORT_ERROR_MESSAGE_RE.test(err.message)
  ) {
    return true;
  }
  return false;
}

export async function withConnection<T>(
  key: string,
  factory: () => Promise<Client>,
  fn: (client: Client) => Promise<T>,
  scope: PoolScope | null = null,
  pool: SSHConnectionPool = connectionPool,
): Promise<T> {
  const client = await pool.getConnection(key, factory, scope);
  let shouldDiscard = false;
  try {
    return await fn(client);
  } catch (error) {
    if (!isClientHealthy(client) || isTransportError(error)) {
      shouldDiscard = true;
    }
    throw error;
  } finally {
    if (shouldDiscard || !isClientHealthy(client)) {
      pool.discardConnection(key, client);
    } else {
      pool.releaseConnection(key, client);
    }
  }
}
