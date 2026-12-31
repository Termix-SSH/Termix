/**
 * A running declared action is a job by itself, so old plugins show up in
 * the bottom bar without a new release. The run row is the history.
 */

import type { OperationRunRecord } from "../database/repositories/operation-repository.js";
import { interruptedJobOf } from "./history.js";
import { jobs } from "./jobs.js";
import type { JobHandle } from "./types.js";

export function startOperationJob(options: {
  runId: string;
  userId: string;
  pluginId: string;
  actionId: string;
  title: string;
  hostId?: number;
  stop: () => void;
}): JobHandle {
  return jobs.start({
    id: options.runId,
    ownerId: options.userId,
    kind: "operation",
    featureId: options.pluginId,
    title: { key: "jobs.title.action", params: { name: options.title } },
    hostIds: options.hostId === undefined ? [] : [options.hostId],
    stop: options.stop,
  });
}

/** Tells owners which jobs the restart cut off. */
export function restoreInterruptedJobs(runs: OperationRunRecord[]): void {
  jobs.restore(
    runs
      .map(interruptedJobOf)
      .filter((job): job is NonNullable<typeof job> => job !== null),
  );
}
