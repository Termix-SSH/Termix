/**
 * The one place long work reports to. Progress stays in memory and reaches
 * the owner's windows over the shared event stream, at most 4 times a second.
 * Only the owner sees or stops a job.
 */

import { randomUUID } from "node:crypto";
import { userEvents, type UserEvents } from "../http/user-events.js";
import { PermissionManager } from "../rbac/permission-manager.js";
import { writeJobEnd, writeJobReopen, writeJobStart } from "./history.js";
import type {
  JobEndOptions,
  JobHandle,
  JobLink,
  JobState,
  JobText,
  JobUpdate,
  PublicJob,
  StartJobInput,
} from "./types.js";
import { oneAtATime } from "../utils/limiter.js";
import { ExpiringMap } from "../utils/expiring-map.js";

export const JOBS_TOPIC = "jobs";
const FLUSH_MS = 250;
const KEEP_FINISHED = 20;
const ACCESS_TTL_MS = 10_000;

interface JobEntry {
  job: PublicJob;
  ownerId: string;
  persist: boolean;
  setPaused?: StartJobInput["setPaused"];
  setSpeedLimit?: StartJobInput["setSpeedLimit"];
  speedLimit?: number | null;
  stop?: () => void | Promise<void>;
  retry?: () => boolean | Promise<boolean>;
  cleanup?: () => Promise<boolean>;
}

type AccessCheck = (userId: string, hostId: number) => Promise<boolean>;

const FINISHED: ReadonlySet<JobState> = new Set(["done", "failed", "stopped"]);

const RESTARTED: JobText = { key: "jobs.detail.restarted" };
const HIDDEN: JobText = { key: "jobs.title.hidden" };

function nowIso(): string {
  return new Date().toISOString();
}

export function createJobs(
  deps: {
    hub?: UserEvents;
    canAccessHost?: AccessCheck;
    history?: {
      start: typeof writeJobStart;
      end: typeof writeJobEnd;
      reopen: typeof writeJobReopen;
    };
  } = {},
) {
  const hub = deps.hub ?? userEvents;
  const history = deps.history ?? {
    start: writeJobStart,
    end: writeJobEnd,
    reopen: writeJobReopen,
  };
  // The end of a very short job must not reach the database before its start.
  const record = (id: string, write: () => Promise<void>) =>
    void oneAtATime(`job-history:${id}`, write);
  const canAccessHost: AccessCheck =
    deps.canAccessHost ??
    (async (userId, hostId) => {
      const access = await PermissionManager.getInstance().canAccessHost(
        userId,
        hostId,
        "connect",
      );
      if (access.checkFailed) throw new Error("Host access check failed");
      return access.hasAccess;
    });

  const entries = new Map<string, JobEntry>();
  const pending = new Map<string, Set<string>>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const lastFlush = new Map<string, number>();
  const access = new ExpiringMap<boolean>(ACCESS_TTL_MS);

  /** Null when it could not be checked, like while the database is away. */
  async function hasHostAccess(
    userId: string,
    hostId: number,
  ): Promise<boolean | null> {
    const key = `${userId}:${hostId}`;
    const cached = access.get(key);
    if (cached !== undefined) return cached;
    try {
      const ok = await canAccessHost(userId, hostId);
      access.set(key, ok);
      return ok;
    } catch {
      return null;
    }
  }

  /**
   * The job as its owner may see it right now. Lost host access hides and stops
   * it, a check that failed only hides it.
   */
  async function visible(entry: JobEntry): Promise<PublicJob> {
    for (const hostId of entry.job.hostIds) {
      const allowed = await hasHostAccess(entry.ownerId, hostId);
      if (allowed) continue;
      if (allowed === false && !FINISHED.has(entry.job.state) && entry.stop) {
        void Promise.resolve(entry.stop()).catch(() => {});
      }
      return {
        ...entry.job,
        title: HIDDEN,
        detail: null,
        hostIds: [],
        link: null,
        progress: null,
        speedLimit: undefined,
        can: { stop: false, retry: false, cleanup: false },
      };
    }
    return entry.job;
  }

  function trim(ownerId: string): void {
    const finished = [...entries.values()]
      .filter(
        (entry) => entry.ownerId === ownerId && FINISHED.has(entry.job.state),
      )
      .sort((a, b) => (b.job.endedAt ?? "").localeCompare(a.job.endedAt ?? ""));
    for (const entry of finished.slice(KEEP_FINISHED)) {
      entries.delete(entry.job.id);
    }
  }

  async function flush(ownerId: string): Promise<void> {
    timers.delete(ownerId);
    lastFlush.set(ownerId, Date.now());
    const ids = pending.get(ownerId);
    pending.delete(ownerId);
    if (!ids || ids.size === 0) return;
    const jobs: PublicJob[] = [];
    const removed: string[] = [];
    for (const id of ids) {
      const entry = entries.get(id);
      if (entry) jobs.push(await visible(entry));
      else removed.push(id);
    }
    if (jobs.length > 0) hub.publish(ownerId, JOBS_TOPIC, "jobs", jobs);
    if (removed.length > 0) {
      hub.publish(ownerId, JOBS_TOPIC, "jobs-removed", removed);
    }
  }

  function changed(ownerId: string, id: string): void {
    let ids = pending.get(ownerId);
    if (!ids) {
      ids = new Set();
      pending.set(ownerId, ids);
    }
    ids.add(id);
    if (timers.has(ownerId)) return;
    const since = Date.now() - (lastFlush.get(ownerId) ?? 0);
    const timer = setTimeout(
      () => void flush(ownerId),
      Math.max(0, FLUSH_MS - since),
    );
    timer.unref?.();
    timers.set(ownerId, timer);
  }

  function finish(
    entry: JobEntry,
    state: "done" | "failed" | "stopped",
    detail: JobText | null | undefined,
    options: JobEndOptions = {},
  ): void {
    const { job } = entry;
    if (FINISHED.has(job.state) && job.state === state) return;
    job.state = state;
    delete job.paused;
    delete job.bytesPerSecond;
    delete job.speedLimit;
    job.endedAt = nowIso();
    if (detail !== undefined) job.detail = detail;
    if (state === "done") job.percent = job.percent === null ? null : 100;
    job.etaSeconds = null;
    job.seen = state === "done";
    job.can = {
      stop: false,
      retry: (options.canRetry ?? false) && entry.retry !== undefined,
      cleanup: (options.canCleanup ?? false) && entry.cleanup !== undefined,
    };
    if (entry.persist) {
      const { endedAt } = job;
      record(job.id, () => history.end(job.id, state, endedAt));
    }
    changed(entry.ownerId, job.id);
    trim(entry.ownerId);
  }

  function handleFor(entry: JobEntry): JobHandle {
    return {
      id: entry.job.id,
      update(patch: JobUpdate) {
        const { job } = entry;
        if (FINISHED.has(job.state)) return;
        if (patch.bytesPerSecond !== undefined)
          job.bytesPerSecond = patch.bytesPerSecond;
        if (patch.canPause !== undefined && entry.setPaused) {
          job.can.pause = patch.canPause && !job.paused;
          job.can.resume = patch.canPause && !!job.paused;
          if (!patch.canPause) delete job.paused;
        }
        if (patch.canLimitSpeed !== undefined && entry.setSpeedLimit) {
          if (patch.canLimitSpeed) job.speedLimit = entry.speedLimit ?? null;
          else delete job.speedLimit;
        }
        // Steps done out of a known total say the percent, like local jobs.
        const { progress } = patch;
        const percent =
          patch.percent !== undefined || !progress || progress.total <= 0
            ? patch.percent
            : (progress.done / progress.total) * 100;
        if (percent !== undefined) {
          job.percent =
            percent === null
              ? null
              : Math.max(0, Math.min(100, Math.round(percent)));
        }
        if (patch.progress !== undefined) job.progress = patch.progress;
        if (patch.etaSeconds !== undefined) job.etaSeconds = patch.etaSeconds;
        if (patch.detail !== undefined) job.detail = patch.detail;
        if (patch.state) job.state = patch.state;
        if (patch.canRetry !== undefined) {
          job.can = { ...job.can, retry: patch.canRetry };
        }
        changed(entry.ownerId, job.id);
      },
      done: (detail) => finish(entry, "done", detail),
      fail: (detail, options) => finish(entry, "failed", detail, options),
      stopped: (detail, options) => finish(entry, "stopped", detail, options),
    };
  }

  return {
    /** How many jobs there are in each state, for /metrics. */
    counts(): Record<string, number> {
      const out: Record<string, number> = {};
      for (const { job } of entries.values()) {
        out[job.state] = (out[job.state] ?? 0) + 1;
      }
      return out;
    },

    start(input: StartJobInput): JobHandle {
      const id = input.id ?? randomUUID();
      const existing = entries.get(id);
      if (existing && existing.ownerId !== input.ownerId) {
        throw new Error("Job id already in use");
      }
      const job: PublicJob = {
        id,
        kind: input.kind,
        title: input.title,
        detail: null,
        hostIds: input.hostIds ?? [],
        percent: null,
        progress: null,
        etaSeconds: null,
        state: input.state ?? "running",
        startedAt: nowIso(),
        endedAt: null,
        can: { stop: input.stop !== undefined, retry: false, cleanup: false },
        link: input.link ?? null,
        seen: false,
      };
      const entry: JobEntry = {
        job,
        ownerId: input.ownerId,
        persist: input.persist ?? false,
        setPaused: input.setPaused,
        setSpeedLimit: input.setSpeedLimit,
        stop: input.stop,
        retry: input.retry,
        cleanup: input.cleanup,
      };
      entries.set(id, entry);
      if (entry.persist && !existing) {
        record(id, () =>
          history.start({
            id,
            kind: input.kind,
            featureId: input.featureId,
            ownerId: input.ownerId,
            hostId: job.hostIds[0] ?? null,
            title: input.title,
            startedAt: job.startedAt,
          }),
        );
      }
      changed(input.ownerId, id);
      return handleFor(entry);
    },

    /** The handle of a job still in memory, for code that only has the id. */
    handle(id: string): JobHandle | null {
      const entry = entries.get(id);
      return entry ? handleFor(entry) : null;
    },

    /** Running jobs and the last finished ones, newest first. */
    async list(ownerId: string): Promise<PublicJob[]> {
      const own = [...entries.values()].filter(
        (entry) => entry.ownerId === ownerId,
      );
      const out: PublicJob[] = [];
      for (const entry of own) out.push(await visible(entry));
      return out.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    },

    async get(ownerId: string, id: string): Promise<PublicJob | null> {
      const entry = entries.get(id);
      if (!entry || entry.ownerId !== ownerId) return null;
      return visible(entry);
    },

    /** Null when the job is not theirs. False when it can't be stopped. */
    async stop(ownerId: string, id: string): Promise<boolean | null> {
      const entry = entries.get(id);
      if (!entry || entry.ownerId !== ownerId) return null;
      const shown = await visible(entry);
      if (!shown.can.stop || FINISHED.has(entry.job.state)) return false;
      await entry.stop?.();
      return true;
    },

    async setPaused(
      ownerId: string,
      id: string,
      paused: boolean,
    ): Promise<boolean | null> {
      const entry = entries.get(id);
      if (!entry || entry.ownerId !== ownerId) return null;
      const shown = await visible(entry);
      if (
        entries.get(id) !== entry ||
        FINISHED.has(entry.job.state) ||
        !shown.can[paused ? "pause" : "resume"] ||
        !entry.setPaused?.(paused)
      )
        return false;
      if (FINISHED.has(entry.job.state)) return false;
      entry.job.paused = paused;
      entry.job.can.pause = !paused;
      entry.job.can.resume = paused;
      changed(ownerId, id);
      return true;
    },

    async setSpeedLimit(
      ownerId: string,
      id: string,
      limit: number | null,
    ): Promise<boolean | null> {
      const entry = entries.get(id);
      if (!entry || entry.ownerId !== ownerId) return null;
      const shown = await visible(entry);
      if (
        entries.get(id) !== entry ||
        !entry.setSpeedLimit ||
        shown.speedLimit === undefined ||
        entry.job.speedLimit === undefined
      )
        return false;
      entry.setSpeedLimit(limit);
      entry.speedLimit = limit;
      entry.job.speedLimit = limit;
      changed(ownerId, id);
      return true;
    },

    async retry(ownerId: string, id: string): Promise<boolean | null> {
      const entry = entries.get(id);
      if (!entry || entry.ownerId !== ownerId) return null;
      const shown = await visible(entry);
      const { job } = entry;
      if (!shown.can.retry || !job.can.retry || !entry.retry) return false;
      // Off while it starts, so a second click does not run it twice.
      job.can = { ...job.can, retry: false };
      let started = false;
      try {
        started = await entry.retry();
      } finally {
        if (!started) job.can = { ...job.can, retry: true };
      }
      if (!started) return false;
      job.state = "running";
      job.endedAt = null;
      job.detail = null;
      job.seen = false;
      job.can = {
        stop: entry.stop !== undefined,
        retry: false,
        cleanup: false,
      };
      if (entry.persist) record(id, () => history.reopen(id));
      changed(ownerId, id);
      return true;
    },

    /** Removes what a stopped job left behind. */
    async cleanup(ownerId: string, id: string): Promise<boolean | null> {
      const entry = entries.get(id);
      if (!entry || entry.ownerId !== ownerId) return null;
      const shown = await visible(entry);
      if (!shown.can.cleanup || !entry.cleanup) return false;
      const all = await entry.cleanup();
      entry.job.can = { ...entry.job.can, cleanup: false };
      entry.job.detail = {
        key: all ? "jobs.detail.cleaned" : "jobs.detail.cleanPartial",
      };
      changed(ownerId, id);
      return true;
    },

    /** The owner opened a finished job, so it leaves the bar. */
    seen(ownerId: string, id: string): boolean {
      const entry = entries.get(id);
      if (!entry || entry.ownerId !== ownerId) return false;
      if (!FINISHED.has(entry.job.state)) return true;
      entry.job.seen = true;
      changed(ownerId, id);
      return true;
    },

    /** Jobs a restart cut off, so their owners learn what happened. */
    restore(
      jobs: Array<{
        id: string;
        ownerId: string;
        kind: string;
        title: JobText;
        hostIds: number[];
        startedAt: string;
        endedAt: string;
        link?: JobLink | null;
      }>,
    ): void {
      for (const item of jobs) {
        if (entries.has(item.id)) continue;
        entries.set(item.id, {
          ownerId: item.ownerId,
          persist: false,
          job: {
            id: item.id,
            kind: item.kind,
            title: item.title,
            detail: RESTARTED,
            hostIds: item.hostIds,
            percent: null,
            progress: null,
            etaSeconds: null,
            state: "stopped",
            startedAt: item.startedAt,
            endedAt: item.endedAt,
            can: { stop: false, retry: false, cleanup: false },
            link: item.link ?? null,
            seen: false,
          },
        });
      }
      for (const ownerId of new Set(jobs.map((job) => job.ownerId))) {
        trim(ownerId);
      }
    },

    /** Sends a window everything it should show, right after it connects. */
    async snapshot(ownerId: string) {
      return [{ event: "jobs-snapshot", data: await this.list(ownerId) }];
    },

    /** Stops and forgets everything of an account that goes away. */
    dropOwner(ownerId: string): void {
      for (const [id, entry] of entries) {
        if (entry.ownerId !== ownerId) continue;
        entries.delete(id);
        if (FINISHED.has(entry.job.state) || !entry.stop) continue;
        void Promise.resolve()
          .then(entry.stop)
          .catch(() => {});
      }
      lastFlush.delete(ownerId);
    },

    clear(): void {
      for (const timer of timers.values()) clearTimeout(timer);
      entries.clear();
      pending.clear();
      timers.clear();
      lastFlush.clear();
      access.clear();
    },
  };
}

/** The server's one job list. */
export const jobs = createJobs();
userEvents.setHello(JOBS_TOPIC, (userId) => jobs.snapshot(userId));
