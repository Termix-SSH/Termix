/**
 * Job history lives in operation_runs, so declared actions and other jobs
 * share one table on every database. Plain jobs are marked by their origin
 * and kept out of the operations run list.
 */

import { createCurrentOperationRepository } from "../database/repositories/factory.js";
import type { OperationRunRecord } from "../database/repositories/operation-repository.js";
import { systemLogger } from "../logging/logger.js";
import type { JobState, JobText } from "./types.js";
import { getErrorMessage } from "../utils/error-message.js";

const JOB_ORIGIN = JSON.stringify({ kind: "job" });

const RUN_STATUS: Record<"done" | "failed" | "stopped", string> = {
  done: "success",
  failed: "failed",
  stopped: "cancelled",
};

function warn(operation: string, error: unknown): void {
  systemLogger.warn("Job history write failed", {
    operation,
    error: getErrorMessage(error),
  });
}

export async function writeJobStart(job: {
  id: string;
  kind: string;
  featureId: string;
  ownerId: string;
  hostId: number | null;
  title: JobText;
  startedAt: string;
}): Promise<void> {
  try {
    await createCurrentOperationRepository().insertRun({
      id: job.id,
      actionId: `job.${job.kind}`,
      actionVersion: 1,
      pluginId: job.featureId,
      pluginVersion: "core",
      userId: job.ownerId,
      username: "",
      origin: JOB_ORIGIN,
      hostId: job.hostId,
      risk: "low",
      status: "running",
      summary: JSON.stringify(job.title),
      createdAt: job.startedAt,
      startedAt: job.startedAt,
    });
  } catch (error) {
    warn("job_history_start", error);
  }
}

export async function writeJobEnd(
  id: string,
  state: "done" | "failed" | "stopped",
  endedAt: string,
): Promise<void> {
  try {
    await createCurrentOperationRepository().updateRunFrom(id, "running", {
      status: RUN_STATUS[state],
      finishedAt: endedAt,
    });
  } catch (error) {
    warn("job_history_end", error);
  }
}

/** A failed job started again under the same id, or one a restart cut off. */
export async function writeJobReopen(
  id: string,
  from: "failed" | "interrupted" = "failed",
): Promise<void> {
  try {
    await createCurrentOperationRepository().updateRunFrom(id, from, {
      status: "running",
      finishedAt: null,
    });
  } catch (error) {
    warn("job_history_reopen", error);
  }
}

/** A row the restart cut off, as the job its owner sees. */
export function interruptedJobOf(run: OperationRunRecord): {
  id: string;
  ownerId: string;
  kind: string;
  title: JobText;
  hostIds: number[];
  startedAt: string;
  endedAt: string;
  state: JobState;
} | null {
  if (!run.userId) return null;
  const isJob = run.origin === JOB_ORIGIN;
  let title: JobText = {
    key: "jobs.title.action",
    params: { name: run.actionId },
  };
  if (isJob && run.summary) {
    try {
      const parsed = JSON.parse(run.summary) as JobText;
      if (parsed && typeof parsed.key === "string") title = parsed;
    } catch {
      // Keeps the plain title.
    }
  }
  return {
    id: run.id,
    ownerId: run.userId,
    kind: isJob ? run.actionId.replace(/^job\./, "") : "operation",
    title,
    hostIds: run.hostId === null ? [] : [run.hostId],
    startedAt: run.startedAt ?? run.createdAt,
    endedAt: run.finishedAt ?? run.createdAt,
    state: "stopped",
  };
}
