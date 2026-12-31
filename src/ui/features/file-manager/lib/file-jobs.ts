import { jobsStore, type LocalJobHandle } from "@/jobs";
import {
  getTransferStatus,
  type TransferProgressResponse,
} from "../api/transfer-api";
import { TransferSpeed } from "./transfer-speed";

/**
 * An upload or download that runs in this tab. Its progress shows in the
 * bottom bar as a job, with Stop calling `stop`.
 */
export function startFileJob(input: {
  kind: "upload" | "download";
  name: string;
  count?: number;
  hostId?: number;
  stop: () => void;
  /** Lets the jobs list change how fast it goes. */
  speed?: TransferSpeed;
}): LocalJobHandle {
  const verb = input.kind === "upload" ? "uploading" : "downloading";
  const count = input.count ?? 1;
  return jobsStore().startLocal({
    kind: `file-${input.kind}`,
    title:
      count === 1 && input.name
        ? { key: `jobs.title.${verb}`, params: { name: input.name } }
        : { key: `jobs.title.${verb}Items`, params: { count } },
    hostIds: input.hostId === undefined ? [] : [input.hostId],
    stop: input.stop,
    setSpeed: input.speed && ((limit) => input.speed!.set(limit)),
  });
}

/**
 * Waits for a copy between hosts to end. The copy is a server job, so its
 * progress, Stop, Retry and Clean up live in the bottom bar; this only tells
 * the caller how it ended so it can refresh.
 */
export async function waitForTransfer(
  transferId: string,
): Promise<TransferProgressResponse> {
  const store = jobsStore();
  store.start();
  await store.waitForEnd(transferId);
  return getTransferStatus(transferId);
}

/**
 * Runs one download as a job. Resolves false when the user stopped it and
 * throws when it failed, so the caller can say why.
 */
export async function runDownloadJob(input: {
  sessionId: string;
  name: string;
  hostId?: number;
  run: (
    onProgress: (progress: { loaded: number; total?: number }) => void,
    signal: AbortSignal,
    transfer: string,
  ) => Promise<unknown>;
}): Promise<boolean> {
  const controller = new AbortController();
  const speed = new TransferSpeed(input.sessionId);
  const job = startFileJob({
    kind: "download",
    name: input.name,
    hostId: input.hostId,
    speed,
    stop: () => controller.abort(),
  });
  try {
    await input.run(
      ({ loaded, total }) => {
        if (controller.signal.aborted) return;
        job.update({
          progress:
            total !== undefined && total > 0
              ? { done: loaded, total, unit: "bytes" }
              : null,
        });
      },
      controller.signal,
      speed.id,
    );
    job.done();
    return true;
  } catch (error) {
    if (controller.signal.aborted) {
      job.stopped();
      return false;
    }
    job.fail({ key: "jobs.detail.downloadFailed" });
    throw error;
  }
}
