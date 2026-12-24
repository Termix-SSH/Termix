/**
 * Host to host copies and moves report to core's jobs, so they show in the
 * bottom bar of every window of their owner and go on after a tab closes.
 */

import { posix } from "node:path";
import { jobs } from "../../jobs/jobs.js";
import type { JobHandle, JobText } from "../../jobs/types.js";
import { forgetConfirmed } from "./transfer-confirmed.js";
import { speedLimits } from "./speed-limit.js";

interface TransferJobInput {
  transferId: string;
  userId: string;
  sourcePaths: string[];
  destPath: string;
  move: boolean;
  sourceHostId?: number;
  destHostId?: number;
  setPaused?: (paused: boolean) => boolean;
  stop: () => void;
  retry: () => boolean;
  cleanup: () => Promise<boolean>;
}

/** The fields of a transfer's progress this reads. */
interface TransferState {
  transferId: string;
  status: "running" | "success" | "partial" | "error" | "cancelled";
  bytesTransferred?: number;
  totalBytes?: number;
  itemsCompleted?: number;
  totalItems?: number;
  failedPaths?: string[];
  retryable?: boolean;
  partialDestRemaining?: boolean;
  cleanupCompleted?: boolean;
  startedAt?: number;
}

interface Tracked {
  handle: JobHandle;
  input: TransferJobInput;
  rateFrom: { at: number; bytes: number };
  bytesPerSecond: number;
  status: TransferState["status"];
}

const tracked = new Map<string, Tracked>();
const KEEP_FINISHED = 200;

/** Finished ones stay so an old retry can reopen them, up to a cap. */
function keepFinished(transferId: string, entry: Tracked): void {
  tracked.set(transferId, entry);
  if (tracked.size <= KEEP_FINISHED) return;
  for (const [id, item] of tracked) {
    if (item.status === "running") continue;
    tracked.delete(id);
    forgetConfirmed(id);
    break;
  }
}

function titleOf(input: TransferJobInput): JobText {
  const count = input.sourcePaths.length;
  const name = posix.basename(input.sourcePaths[0] ?? "") || "/";
  if (count === 1) {
    return {
      key: input.move ? "jobs.title.moving" : "jobs.title.copying",
      params: { name },
    };
  }
  return {
    key: input.move ? "jobs.title.movingItems" : "jobs.title.copyingItems",
    params: { count },
  };
}

function open(input: TransferJobInput): Tracked {
  const hostIds = [input.sourceHostId, input.destHostId].filter(
    (id, index, all): id is number =>
      typeof id === "number" && all.indexOf(id) === index,
  );
  // Started again: the job shows the default, so it must run at it.
  speedLimits.set(input.userId, input.transferId, null);
  const handle = jobs.start({
    id: input.transferId,
    ownerId: input.userId,
    kind: input.move ? "file-move" : "file-copy",
    featureId: "file-manager",
    title: titleOf(input),
    hostIds,
    link:
      input.destHostId === undefined
        ? undefined
        : {
            tabType: "files",
            hostId: input.destHostId,
            data: { initialPath: input.destPath },
          },
    persist: true,
    setPaused: input.setPaused,
    setSpeedLimit: (limit) =>
      speedLimits.set(input.userId, input.transferId, limit),
    stop: input.stop,
    retry: input.retry,
    cleanup: input.cleanup,
  });
  const entry: Tracked = {
    handle,
    input,
    rateFrom: { at: Date.now(), bytes: 0 },
    bytesPerSecond: 0,
    status: "running",
  };
  tracked.set(input.transferId, entry);
  return entry;
}

/** While bytes go through Termix they can be paused and slowed down. */
export function setTransferPausable(id: string, canPause: boolean) {
  tracked.get(id)?.handle.update({ canPause, canLimitSpeed: canPause });
}

export function startTransferJob(input: TransferJobInput): void {
  open(input);
}

/** Called on every progress change; the jobs list throttles what is sent. */
export function reportTransferJob(state: TransferState): void {
  let entry = tracked.get(state.transferId);
  if (!entry) return;
  // Started again through the old retry route.
  if (entry.status !== "running" && state.status === "running") {
    entry = open(entry.input);
  }
  entry.status = state.status;
  const { handle } = entry;

  if (state.status === "running") {
    const total = state.totalBytes ?? 0;
    const done = state.bytesTransferred ?? 0;
    const now = Date.now();
    const elapsed = (now - entry.rateFrom.at) / 1000;
    if (elapsed >= 1 && done >= entry.rateFrom.bytes) {
      const rate = (done - entry.rateFrom.bytes) / elapsed;
      entry.bytesPerSecond = entry.bytesPerSecond
        ? entry.bytesPerSecond * 0.7 + rate * 0.3
        : rate;
      entry.rateFrom = { at: now, bytes: done };
    }
    if (total > 0) {
      handle.update({
        bytesPerSecond: entry.bytesPerSecond,
        percent: (done / total) * 100,
        progress: { done, total, unit: "bytes" },
        etaSeconds:
          entry.bytesPerSecond > 0
            ? Math.round((total - done) / entry.bytesPerSecond)
            : null,
      });
    } else if (state.totalItems) {
      const items = state.itemsCompleted ?? 0;
      handle.update({
        percent: (items / state.totalItems) * 100,
        progress: { done: items, total: state.totalItems, unit: "items" },
      });
    }
    return;
  }

  tracked.delete(state.transferId);
  if (state.status === "success") {
    handle.done();
  } else if (state.status === "partial") {
    handle.fail({
      key: "jobs.detail.partial",
      params: { count: state.failedPaths?.length ?? 0 },
    });
    keepFinished(state.transferId, entry);
  } else if (state.status === "error") {
    handle.fail(
      { key: "jobs.detail.copyFailed" },
      { canRetry: state.retryable === true },
    );
    keepFinished(state.transferId, entry);
  } else {
    const leftovers =
      state.partialDestRemaining === true && !state.cleanupCompleted;
    handle.stopped(leftovers ? { key: "jobs.detail.partialLeft" } : null, {
      canCleanup: leftovers,
    });
    keepFinished(state.transferId, entry);
  }
}
