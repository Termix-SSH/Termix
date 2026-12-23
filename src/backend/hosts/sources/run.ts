/**
 * One sync of one source: list, match, write, then note how it went. A run
 * someone started shows as a job. A scheduled one is quiet, with a single
 * alert once it has failed a few times in a row.
 */

import { createCurrentHostSourceRepository } from "../../database/repositories/factory.js";
import type { HostSourceRecord } from "../../database/repositories/host-source-repository.js";
import { userEvents } from "../../http/user-events.js";
import { jobs, JOBS_TOPIC } from "../../jobs/jobs.js";
import type { JobText } from "../../jobs/types.js";
import { sendCoreAlert } from "../../notify/core-notify.js";
import { findUsableCredential } from "../usable-credential.js";
import { runAsActor } from "../../plugins/actor.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { sshLogger } from "../../logging/logger.js";
import { PermissionManager } from "../../rbac/permission-manager.js";
import { reconcile, type SyncResult } from "./reconcile.js";
import { sourceType } from "./registry.js";
import { SourceError, type SourceType } from "./types.js";
import type { SourceMessage } from "../../../types/host-sources.js";

/** Failures in a row before the owner hears about it, once. */
const ALERT_AFTER = 3;

const running = new Set<number>();
const locks = new Map<string, Promise<void>>();

/**
 * Two sources of one user must not both look for a machine's host while the
 * other is still adding it.
 */
async function withUserLock<T>(
  userId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const previous = locks.get(userId) ?? Promise.resolve();
  let release!: () => void;
  const mine = previous.then(
    () => new Promise<void>((resolve) => (release = resolve)),
  );
  locks.set(userId, mine);
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(userId) === mine) locks.delete(userId);
  }
}

export function isSourceRunning(id: number): boolean {
  return running.has(id);
}

export function sourceConfig(
  source: Pick<HostSourceRecord, "config">,
): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(source.config);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** The type of a source, once it is clear the user may still use it. */
export async function usableType(
  userId: string,
  typeId: string,
): Promise<SourceType> {
  const type = sourceType(typeId);
  if (!type) throw new SourceError("hostSources.error.typeOff");
  const permissions = PermissionManager.getInstance();
  for (const permission of ["hosts.create", "hosts.edit", type.permission]) {
    if (permission && !(await permissions.hasPermission(userId, permission))) {
      throw new SourceError("hostSources.error.notAllowed");
    }
  }
  return type;
}

export function sourceFailure(error: unknown): SourceMessage {
  return error instanceof SourceError
    ? error.toMessage()
    : { key: "hostSources.error.failed" };
}

interface SyncOptions {
  picks?: ReadonlySet<string>;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

async function runSync(
  source: HostSourceRecord,
  options: SyncOptions,
): Promise<SyncResult> {
  const type = await usableType(source.userId, source.type);
  const store = createCurrentHostSourceRepository();
  const config = sourceConfig(source);
  const links = await store.listLinks([source.id]);
  const listing = await type.list({
    userId: source.userId,
    config,
    secrets: store.openSecrets(source),
    quick: false,
    known: new Set(
      links.flatMap((link) => (link.hostId ? [link.machineId] : [])),
    ),
    signal: options.signal,
    onProgress: options.onProgress,
  });
  options.signal?.throwIfAborted();
  // A machine with a login of its own still wants the name people use here.
  const credential =
    source.authType === "credential" &&
    source.credentialId &&
    listing.machines.some((machine) => machine.login)
      ? await findUsableCredential(source.credentialId, source.userId)
      : null;
  return withUserLock(source.userId, async () => {
    // Saved first, so another node of the same cluster finds these links.
    const scope = listing.scope ?? null;
    if (scope !== source.scope) {
      await store.update(source.userId, source.id, { scope });
    }
    return reconcile({
      source: { ...source, scope },
      config,
      type,
      listing,
      store,
      picks: options.picks,
      credentialUsername: credential?.username,
      signal: options.signal,
      onError: (machine, error) =>
        sshLogger.warn("A host source could not write a host", {
          operation: "host_source_write",
          sourceId: source.id,
          machine,
          error: getErrorMessage(error),
        }),
    });
  });
}

/**
 * Syncs a source as its owner and saves the outcome on it. Throws what went
 * wrong, or null when the source is already being synced.
 */
export async function syncSource(
  source: HostSourceRecord,
  options: SyncOptions = {},
): Promise<SyncResult | null> {
  if (running.has(source.id)) return null;
  running.add(source.id);
  const store = createCurrentHostSourceRepository();
  const finish = (values: Parameters<typeof store.update>[2]) =>
    store.update(source.userId, source.id, {
      lastSyncAt: new Date().toISOString(),
      ...values,
    });
  try {
    const result = await runAsActor(source.userId, "asUser", () =>
      runSync(source, options),
    );
    await finish({ lastStatus: "ok", lastError: null, failCount: 0 });
    // Open windows load their host list again. Every window has this topic.
    userEvents.publish(source.userId, JOBS_TOPIC, "hosts-changed", {});
    return result;
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (!(error instanceof SourceError)) {
      sshLogger.warn("A host source could not be synced", {
        operation: "host_source_sync",
        sourceId: source.id,
        type: source.type,
        error: getErrorMessage(error),
      });
    }
    const failCount = source.failCount + 1;
    await finish({
      lastStatus: "error",
      lastError: JSON.stringify(sourceFailure(error)),
      failCount,
    });
    if (source.keepInSync && failCount === ALERT_AFTER) {
      await sendCoreAlert({
        title: `${source.name} could not be synced`,
        body: `The last ${ALERT_AFTER} syncs of this host source failed. Open Hosts, Import and export, Sources to see why.`,
        severity: "warning",
        category: "termix.host_source_failed",
        audience: { userId: source.userId },
        dedupeKey: `host-source-${source.id}`,
      });
    }
    throw error;
  } finally {
    running.delete(source.id);
  }
}

/** The one line a finished job shows. */
function summary(result: SyncResult): JobText {
  if (result.failed > 0) {
    return {
      key: "hostSources.job.partial",
      params: { count: result.failed },
    };
  }
  const added = result.created + result.linked;
  if (result.waiting > 0) {
    return {
      key: "hostSources.job.doneWaiting",
      params: { added, waiting: result.waiting },
    };
  }
  if (result.notAdded > 0) {
    return {
      key: "hostSources.job.doneNotAdded",
      params: { updated: result.updated, count: result.notAdded },
    };
  }
  return {
    key: "hostSources.job.done",
    params: {
      added,
      updated: result.updated,
      gone: result.gone + result.deleted,
    },
  };
}

/** Starts a sync someone asked for. False when one is already running. */
export function startSourceJob(
  source: HostSourceRecord,
  picks?: ReadonlySet<string>,
): boolean {
  if (running.has(source.id)) return false;
  const abort = new AbortController();
  const job = jobs.start({
    ownerId: source.userId,
    kind: "host-source",
    featureId: "hosts",
    title: {
      key: picks ? "hostSources.job.importing" : "hostSources.job.syncing",
      params: { name: source.name },
    },
    link: { tabType: "hosts" },
    persist: true,
    stop: () => abort.abort(),
  });
  void syncSource(source, {
    picks,
    signal: abort.signal,
    onProgress: (done, total) =>
      job.update({ progress: { done, total, unit: "items" } }),
  }).then(
    (result) => {
      if (result?.failed) job.fail(summary(result));
      else job.done(result ? summary(result) : null);
    },
    (error: unknown) => {
      if (abort.signal.aborted) job.stopped();
      else job.fail(sourceFailure(error));
    },
  );
  return true;
}
