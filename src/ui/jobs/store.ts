import { createListeners } from "@/lib/listeners";
import { useSyncExternalStore } from "react";
import type {
  JobProgress,
  JobText,
  PublicJob,
} from "../../types/jobs/types.js";
import type { UserEventsClient } from "@/lib/user-events";

/** A job in this window: from the server, or local work like an upload. */
export interface ClientJob extends PublicJob {
  /** Runs in this browser tab and dies with it. */
  local: boolean;
  /** This window's clock when it first heard of the job, and of its end. */
  receivedAt: number;
  endedReceivedAt: number | null;
}

interface JobsApi {
  list: () => Promise<PublicJob[]>;
  act: (
    id: string,
    action: "stop" | "retry" | "cleanup" | "seen" | "pause" | "resume",
  ) => Promise<void>;
  setSpeed: (id: string, limit: number | null) => Promise<void>;
}

export interface LocalJobInput {
  kind: string;
  title: JobText;
  hostIds?: number[];
  stop?: () => void;
  /** Bytes per second, 0 for no limit, null for the default. */
  setSpeed?: (limit: number | null) => Promise<void>;
}

export interface LocalJobHandle {
  readonly id: string;
  update(patch: {
    percent?: number | null;
    progress?: JobProgress | null;
    etaSeconds?: number | null;
    detail?: JobText | null;
  }): void;
  done(detail?: JobText | null): void;
  fail(detail?: JobText | null): void;
  stopped(detail?: JobText | null): void;
}

const KEEP_FINISHED = 20;
const ENDED: ReadonlySet<string> = new Set(["done", "failed", "stopped"]);

let localSeq = 0;

/**
 * Every job of the signed in user, for the bottom bar and the button that
 * started one. One store per window, fed by the shared event stream.
 */
export function createJobsStore(deps: {
  events: UserEventsClient;
  api: JobsApi;
}) {
  const jobs = new Map<string, ClientJob>();
  const listeners = createListeners();
  const waiters = new Map<
    string,
    Set<{ resolve: () => void; reject: (reason: Error) => void }>
  >();
  let generation = 0;
  const settle = (id: string, ended: boolean) => {
    for (const waiter of waiters.get(id) ?? []) {
      if (ended) waiter.resolve();
      else waiter.reject(new Error("Job is no longer available"));
    }
    waiters.delete(id);
  };
  const localStops = new Map<string, () => void>();
  const localSpeeds = new Map<string, NonNullable<LocalJobInput["setSpeed"]>>();
  let snapshot: ClientJob[] = [];
  let offs: Array<() => void> = [];

  const emit = () => {
    const ended = [...jobs.values()]
      .filter((job) => ENDED.has(job.state))
      .sort((a, b) => (b.endedAt ?? "").localeCompare(a.endedAt ?? ""));
    for (const job of ended.slice(KEEP_FINISHED)) jobs.delete(job.id);
    snapshot = [...jobs.values()].sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt),
    );
    listeners.emit();
  };

  const merge = (list: PublicJob[], replace: boolean) => {
    if (replace) {
      const keep = new Set(list.map((job) => job.id));
      for (const id of waiters.keys())
        if (!keep.has(id) && jobs.has(id)) settle(id, false);
      for (const [id, job] of jobs) {
        if (!job.local && !keep.has(id)) jobs.delete(id);
      }
    }
    const now = Date.now();
    for (const job of list) {
      const known = jobs.get(job.id);
      const ended = ENDED.has(job.state);
      if (ended) settle(job.id, true);
      jobs.set(job.id, {
        ...job,
        local: false,
        receivedAt: known?.receivedAt ?? now,
        endedReceivedAt: ended
          ? (known?.endedReceivedAt ??
            Math.min(now, Date.parse(job.endedAt ?? "") || now))
          : null,
      });
    }
    emit();
  };

  const patchLocal = (id: string, patch: Partial<ClientJob>) => {
    const job = jobs.get(id);
    if (!job || ENDED.has(job.state)) return;
    jobs.set(id, { ...job, ...patch });
    emit();
  };

  const endLocal = (
    id: string,
    state: "done" | "failed" | "stopped",
    detail?: JobText | null,
  ) => {
    const job = jobs.get(id);
    if (!job || ENDED.has(job.state)) return;
    localStops.delete(id);
    localSpeeds.delete(id);
    jobs.set(id, {
      ...job,
      speedLimit: undefined,
      state,
      detail: detail === undefined ? job.detail : detail,
      endedAt: new Date().toISOString(),
      endedReceivedAt: Date.now(),
      percent: state === "done" && job.percent !== null ? 100 : job.percent,
      etaSeconds: null,
      seen: state === "done",
      can: { stop: false, retry: false, cleanup: false },
    });
    emit();
  };

  return {
    start(): void {
      if (offs.length > 0) return;
      const { events } = deps;
      offs = [
        events.on("jobs-snapshot", (data) =>
          merge(Array.isArray(data) ? (data as PublicJob[]) : [], true),
        ),
        events.on("jobs", (data) =>
          merge(Array.isArray(data) ? (data as PublicJob[]) : [], false),
        ),
        events.on("jobs-removed", (data) => {
          for (const id of Array.isArray(data) ? data : []) {
            settle(String(id), false);
            jobs.delete(String(id));
          }
          emit();
        }),
        events.want("jobs"),
      ];
    },

    stop(): void {
      for (const off of offs) off();
      offs = [];
      generation++;
      for (const id of waiters.keys()) settle(id, false);
      for (const stop of localStops.values()) stop();
      localStops.clear();
      localSpeeds.clear();
      jobs.clear();
      emit();
    },

    waitForEnd(id: string): Promise<void> {
      const job = jobs.get(id);
      if (job && ENDED.has(job.state)) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const group = waiters.get(id) ?? new Set();
        group.add({ resolve, reject });
        waiters.set(id, group);
      });
    },

    /** Work done in this tab, like an upload from this computer. */
    startLocal(input: LocalJobInput): LocalJobHandle {
      localSeq += 1;
      const id = `local-${Date.now()}-${localSeq}`;
      jobs.set(id, {
        id,
        kind: input.kind,
        title: input.title,
        detail: null,
        hostIds: input.hostIds ?? [],
        percent: null,
        progress: null,
        etaSeconds: null,
        state: "running",
        startedAt: new Date().toISOString(),
        endedAt: null,
        can: { stop: input.stop !== undefined, retry: false, cleanup: false },
        ...(input.setSpeed ? { speedLimit: null } : {}),
        link: null,
        seen: false,
        local: true,
        receivedAt: Date.now(),
        endedReceivedAt: null,
      });
      if (input.stop) localStops.set(id, input.stop);
      if (input.setSpeed) localSpeeds.set(id, input.setSpeed);
      emit();
      let sample: { at: number; done: number } | null = null;
      let rate = 0;
      return {
        id,
        update: (patch) => {
          const next: Partial<ClientJob> = { ...patch };
          const { progress } = patch;
          if (progress && patch.percent === undefined && progress.total > 0) {
            next.percent = (progress.done / progress.total) * 100;
          }
          if (typeof next.percent === "number") {
            next.percent = Math.max(0, Math.min(100, Math.round(next.percent)));
          }
          if (progress && patch.etaSeconds === undefined) {
            const now = Date.now();
            if (sample && now - sample.at >= 500) {
              const current =
                ((progress.done - sample.done) * 1000) / (now - sample.at);
              rate = rate > 0 ? rate * 0.7 + current * 0.3 : current;
              sample = { at: now, done: progress.done };
            } else if (!sample) {
              sample = { at: now, done: progress.done };
            }
            if (progress.unit === "bytes") next.bytesPerSecond = rate;
            next.etaSeconds =
              rate > 0 && progress.total > progress.done
                ? Math.round((progress.total - progress.done) / rate)
                : null;
          }
          patchLocal(id, next);
        },
        done: (detail) => endLocal(id, "done", detail),
        fail: (detail) => endLocal(id, "failed", detail),
        stopped: (detail) => endLocal(id, "stopped", detail),
      };
    },

    async act(
      id: string,
      action: "stop" | "retry" | "cleanup" | "seen" | "pause" | "resume",
    ): Promise<void> {
      const job = jobs.get(id);
      if (job?.local) {
        if (action === "stop") localStops.get(id)?.();
        if (action === "seen" && ENDED.has(job.state)) {
          jobs.set(id, { ...job, seen: true });
          emit();
        }
        return;
      }
      if (action === "seen" && job) {
        jobs.set(id, { ...job, seen: true });
        emit();
      }
      await deps.api.act(id, action);
    },

    /** How fast one running transfer may go. Null is the user's default. */
    async setSpeed(id: string, limit: number | null): Promise<void> {
      if (!jobs.get(id)?.local) return deps.api.setSpeed(id, limit);
      await localSpeeds.get(id)?.(limit);
      patchLocal(id, { speedLimit: limit });
    },

    /** Loads the list again, for when the stream is not up. */
    async reload(): Promise<void> {
      const account = generation;
      const list = await deps.api.list();
      if (account === generation) merge(list, true);
    },

    /** True while work runs that dies when this tab closes. */
    hasLocalRunning(): boolean {
      return [...jobs.values()].some(
        (job) => job.local && !ENDED.has(job.state),
      );
    },

    subscribe: listeners.subscribe,

    list: (): ClientJob[] => snapshot,
  };
}

export type JobsStore = ReturnType<typeof createJobsStore>;

export function useJobs(store: JobsStore): ClientJob[] {
  return useSyncExternalStore(store.subscribe, store.list, store.list);
}

export function isJobEnded(job: PublicJob): boolean {
  return ENDED.has(job.state);
}
