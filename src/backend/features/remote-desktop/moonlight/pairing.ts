import crypto from "node:crypto";
import type { MoonlightClient } from "./client.js";

export type PairState = "waiting" | "paired" | "failed" | "expired";

interface PairJob {
  id: string;
  /** Everyone who was shown the PIN. */
  userIds: Set<string>;
  hostId: number;
  pin: string;
  state: PairState;
  abort: AbortController;
}

// Sunshine drops a pairing nobody answered after 5 minutes.
const WAIT_MS = 5 * 60_000;
const KEEP_RESULT_MS = 5 * 60_000;

export interface PairJobs {
  start(userId: string, hostId: number): Promise<{ id: string; pin: string }>;
  state(id: string, userId: string): PairState | null;
  stopAll(): void;
}

export function createPairJobs(
  client: Pick<MoonlightClient, "pair">,
  options: { waitMs?: number; keepResultMs?: number } = {},
): PairJobs {
  const waitMs = options.waitMs ?? WAIT_MS;
  const keepResultMs = options.keepResultMs ?? KEEP_RESULT_MS;
  const jobs = new Map<string, PairJob>();

  const finish = (job: PairJob, state: PairState) => {
    if (job.state !== "waiting") return;
    job.state = state;
    job.abort.abort();
    setTimeout(() => jobs.delete(job.id), keepResultMs).unref();
  };

  const starting = new Map<number, Promise<PairJob>>();

  const begin = async (hostId: number): Promise<PairJob> => {
    const abort = new AbortController();
    const pairing = await client.pair(hostId, abort.signal);
    const job: PairJob = {
      id: crypto.randomUUID(),
      userIds: new Set(),
      hostId,
      pin: pairing.pin,
      state: "waiting",
      abort,
    };
    jobs.set(job.id, job);
    const timer = setTimeout(() => finish(job, "expired"), waitMs);
    timer.unref();
    void pairing.result.then((paired) => {
      clearTimeout(timer);
      finish(job, paired ? "paired" : "failed");
    });
    return job;
  };

  return {
    start: async (userId, hostId) => {
      // Sunshine refuses a second pairing until the first one is over, even
      // when that one was dropped, so a new try gets the PIN that still works.
      let started = starting.get(hostId);
      if (!started) {
        const open = [...jobs.values()].find(
          (job) => job.hostId === hostId && job.state === "waiting",
        );
        started = open ? Promise.resolve(open) : begin(hostId);
        starting.set(hostId, started);
        const done = () => starting.delete(hostId);
        started.then(done, done);
      }
      const job = await started;
      job.userIds.add(userId);
      return { id: job.id, pin: job.pin };
    },

    state: (id, userId) => {
      const job = jobs.get(id);
      return job?.userIds.has(userId) ? job.state : null;
    },

    stopAll: () => {
      for (const job of jobs.values()) finish(job, "expired");
      jobs.clear();
    },
  };
}
