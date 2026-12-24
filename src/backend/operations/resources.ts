/**
 * Reads for All hosts tables and status tiles.
 *
 * Asking every host over SSH on each page load cannot hold up, so a request
 * answers right away from memory and refreshes stale hosts behind it. The page
 * polls and the table fills in as hosts answer. Results stay in memory, never
 * SQLite, since a save rewrites the whole database.
 *
 * Keys include the user: someone a host is shared with can have their own
 * login there and see different rows.
 */

import { ConcurrentLimiter } from "../utils/limiter.js";
import type { ResourceListResult } from "../plugins/sdk/operations.js";
import { RESOURCE_FRESH_MS } from "./constants.js";
import { coalesce, MAX_RUNNING } from "./limits.js";
import { getAction } from "./registry.js";
import { matchesWhen } from "../plugins/sdk/operations.js";
import { whenSettings } from "./hosts.js";
import type { ActorOrigin } from "../plugins/actor.js";
import { hostStatus } from "../plugins/host-status-provider.js";
import { PermissionManager } from "../rbac/permission-manager.js";
import { loadProbeTargets } from "../plugins/ctx-probe.js";

type HostReadState =
  "ok" | "loading" | "offline" | "error" | "no-access" | "not-applicable";

interface CacheEntry {
  value: unknown;
  error?: string;
  fetchedAt: number;
}

interface HostRead<T> {
  hostId: number;
  state: HostReadState;
  value?: T;
  error?: string;
  fetchedAt?: string;
}

const cache = new Map<string, CacheEntry>();
const MAX_ENTRIES = 20_000;

function stableSerialize(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerialize(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return "";
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableSerialize(v)}`).join(",")}}`;
}

function cacheKey(
  userId: string,
  actionId: string,
  hostId: number,
  input?: Record<string, unknown>,
): string {
  const inputKey = stableSerialize(input);
  return inputKey
    ? `${userId}|${actionId}|${inputKey}|${hostId}`
    : `${userId}|${actionId}|${hostId}`;
}

/** After a change, the next read of this host goes back to the host. */
export function dropResourceCache(hostId: number): void {
  const suffix = `|${hostId}`;
  for (const key of cache.keys()) {
    if (key.endsWith(suffix)) cache.delete(key);
  }
}

function remember(key: string, entry: CacheEntry): void {
  if (cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.delete(key);
  cache.set(key, entry);
}

function isOffline(hostId: number): boolean {
  const status = hostStatus.get(hostId) as
    string | { status?: string } | null | undefined;
  const value = typeof status === "string" ? status : status?.status;
  return value === "offline";
}

interface ReadOptions {
  userId: string;
  actionId: string;
  hostIds?: number[];
  refresh?: boolean;
  /** How long a cached answer stays fresh. Defaults to RESOURCE_FRESH_MS. */
  freshMs?: number;
  input?: Record<string, unknown>;
  origin: ActorOrigin;
  /** Lookups shared by every read in one request. */
  scope?: ReadScope;
}

/**
 * Host lookups for one request. A page reading many signals asks the same
 * questions about the same hosts for each one, so they are made once.
 */
interface ReadScope {
  targets: Map<string, ReturnType<typeof loadProbeTargets>>;
  access: Map<string, ReturnType<PermissionManager["hostAccessChecker"]>>;
  settings: Map<string, ReturnType<typeof whenSettings>>;
}

export function createReadScope(): ReadScope {
  return { targets: new Map(), access: new Map(), settings: new Map() };
}

/**
 * How many hosts are read at once, and how many may wait in line. Whoever does
 * not fit in is read on a later poll, so a big fleet does not pile up work for
 * a page that may be closed by then. Half of all runs, so hosts that don't
 * answer never keep an action someone started waiting.
 */
const refreshes = new ConcurrentLimiter(MAX_RUNNING / 2);
const MAX_WAITING_REFRESHES = 256;

function memo<T>(map: Map<string, T>, key: string, load: () => T): T {
  let value = map.get(key);
  if (value === undefined) {
    value = load();
    map.set(key, value);
  }
  return value;
}

function refreshHost(
  options: ReadOptions,
  hostId: number,
  key: string,
): Promise<unknown> {
  const refresh = async () => {
    const { runOperation, OperationError } = await import("./gate.js");
    try {
      const outcome = await runOperation({
        actionId: options.actionId,
        hostId,
        input: options.input,
        internal: true,
        userId: options.userId,
        origin: options.origin,
      });
      if (outcome.status !== "success") {
        remember(key, {
          value: undefined,
          error: outcome.error ?? outcome.status,
          fetchedAt: Date.now(),
        });
        return;
      }
      remember(key, { value: outcome.data, fetchedAt: Date.now() });
    } catch (error) {
      remember(key, {
        value: undefined,
        error:
          error instanceof OperationError || error instanceof Error
            ? error.message
            : String(error),
        fetchedAt: Date.now(),
      });
    }
  };
  return coalesce(key, () => refreshes.run(refresh));
}

/** One entry per host the user can reach. Never waits on a host. */
export async function readAcrossHosts<T>(
  options: ReadOptions,
): Promise<HostRead<T>[]> {
  const registration = getAction(options.actionId);
  if (!registration) return [];
  const { action } = registration;
  const { getPluginRuntime } = await import("../plugins/index.js");
  const manifest = getPluginRuntime().loader.get(
    registration.pluginId,
  )?.manifest;
  if (!manifest) return [];

  const scope = options.scope ?? createReadScope();
  const [targets, access] = await Promise.all([
    memo(scope.targets, options.hostIds?.join(",") ?? "*", () =>
      loadProbeTargets(options.userId, options.hostIds),
    ),
    memo(scope.access, options.userId, () =>
      PermissionManager.getInstance().hostAccessChecker(options.userId),
    ),
  ]);
  const level = action.hostAccess ?? "edit";
  const settings = action.when
    ? await memo(
        scope.settings,
        `${registration.pluginId}|${options.hostIds?.join(",") ?? "*"}`,
        () =>
          whenSettings(
            manifest,
            targets.map((target) => target.id),
          ),
      )
    : null;
  const never: Array<() => void> = [];
  const stale: Array<() => void> = [];

  const readOne = (hostId: number): HostRead<T> | null => {
    if (!access(hostId, level).hasAccess) return { hostId, state: "no-access" };
    if (!matchesWhen(action.when, { settings: settings?.get(hostId) })) {
      return null;
    }

    const key = cacheKey(
      options.userId,
      options.actionId,
      hostId,
      options.input,
    );
    const cached = cache.get(key);
    const fresh =
      cached &&
      Date.now() - cached.fetchedAt < (options.freshMs ?? RESOURCE_FRESH_MS);

    if (isOffline(hostId)) {
      return {
        hostId,
        state: "offline",
        value: cached?.value as T | undefined,
        fetchedAt: cached
          ? new Date(cached.fetchedAt).toISOString()
          : undefined,
      };
    }
    if (!fresh || options.refresh) {
      (cached ? stale : never).push(
        () => void refreshHost(options, hostId, key),
      );
    }
    if (!cached) return { hostId, state: "loading" };
    if (cached.error) {
      return {
        hostId,
        state: "error",
        error: cached.error,
        fetchedAt: new Date(cached.fetchedAt).toISOString(),
      };
    }
    return {
      hostId,
      state: "ok",
      value: cached.value as T,
      fetchedAt: new Date(cached.fetchedAt).toISOString(),
    };
  };

  const reads = targets.map((target) => readOne(target.id));
  // Hosts nobody read yet go first, or the first ones in the list would take
  // every turn on a big fleet.
  for (const start of [...never, ...stale]) {
    if (refreshes.pendingCount >= MAX_WAITING_REFRESHES) break;
    start();
  }
  return reads.filter((read): read is HostRead<T> => read !== null);
}

const SERVER = "server";

/** After a change to a server wide resource, its signals read again. */
export function dropServerSignals(): void {
  for (const key of cache.keys()) {
    if (key.endsWith(`|${SERVER}`)) cache.delete(key);
  }
}

/**
 * A server wide signal, cached like host reads so a polling page does not
 * run the plugin's read on every request. Waits only on the first read.
 */
export async function readServerSignal(options: {
  userId: string;
  actionId: string;
  freshMs?: number;
  origin: ActorOrigin;
}): Promise<unknown> {
  const key = `${options.userId}|${options.actionId}|${SERVER}`;
  const run = () =>
    coalesce(key, async () => {
      const { runOperation } = await import("./gate.js");
      const outcome = await runOperation({
        actionId: options.actionId,
        internal: true,
        userId: options.userId,
        origin: options.origin,
      }).catch(() => null);
      remember(key, { value: outcome?.data, fetchedAt: Date.now() });
    });
  const cached = cache.get(key);
  if (!cached) {
    await run();
    return cache.get(key)?.value;
  }
  if (Date.now() - cached.fetchedAt >= (options.freshMs ?? RESOURCE_FRESH_MS)) {
    void run();
  }
  return cached.value;
}

interface ResourceRow {
  hostId: number;
  key: string;
  row: Record<string, unknown>;
}

/** Flattens per host reads into table rows, keeping each host's state. */
export function flattenResourceRows(
  reads: HostRead<ResourceListResult>[],
  keyField: string,
): { rows: ResourceRow[]; hosts: Omit<HostRead<unknown>, "value">[] } {
  const rows: ResourceRow[] = [];
  const hosts: Omit<HostRead<unknown>, "value">[] = [];
  for (const read of reads) {
    const { value, ...state } = read;
    hosts.push(state);
    for (const row of value?.rows ?? []) {
      rows.push({ hostId: read.hostId, key: String(row[keyField]), row });
    }
  }
  return { rows, hosts };
}

/** Test seam. */
export function clearResourceCache(): void {
  cache.clear();
}
