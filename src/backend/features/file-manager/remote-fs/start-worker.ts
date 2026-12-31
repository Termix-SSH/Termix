import { Worker } from "node:worker_threads";

/** What one connection's worker may use before it is ended. */
export const REMOTE_WORKER_LIMITS = {
  maxOldGenerationSizeMb: 192,
  maxYoungGenerationSizeMb: 32,
} as const;

export function startRemoteWorker(): Worker {
  return new Worker(new URL("./worker.js", import.meta.url), {
    resourceLimits: REMOTE_WORKER_LIMITS,
  });
}
