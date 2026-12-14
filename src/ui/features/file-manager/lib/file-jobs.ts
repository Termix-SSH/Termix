import { jobsStore, type LocalJobHandle } from "@/jobs";
import {
  getTransferStatus,
  type TransferProgressResponse,
} from "../api/transfer-api";

const ENDED = new Set(["success", "partial", "error", "cancelled"]);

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
  });
}

/**
 * Waits for a copy between hosts to end. The copy is a server job, so its
 * progress, Stop, Retry and Clean up live in the bottom bar; this only tells
 * the caller how it ended so it can refresh.
 */
export function waitForTransfer(
  transferId: string,
  pollMs = 3000,
): Promise<TransferProgressResponse> {
  return new Promise((resolve, reject) => {
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let checking = false;
    const store = jobsStore();

    const finish = (
      status: TransferProgressResponse | null,
      error?: unknown,
    ) => {
      if (finished) return;
      finished = true;
      off();
      if (timer) clearTimeout(timer);
      if (status) resolve(status);
      else reject(error);
    };

    const check = async () => {
      if (finished || checking) return;
      checking = true;
      try {
        const status = await getTransferStatus(transferId);
        if (ENDED.has(status.status)) finish(status);
      } catch (error) {
        finish(null, error);
      } finally {
        checking = false;
      }
      if (!finished) timer = setTimeout(() => void check(), pollMs);
    };

    const off = store.subscribe(() => {
      const job = store.list().find((item) => item.id === transferId);
      if (job && job.state !== "running" && job.state !== "waiting") {
        if (timer) clearTimeout(timer);
        void check();
      }
    });
    store.start();
    void check();
  });
}

/**
 * Runs one download as a job. Resolves false when the user stopped it and
 * throws when it failed, so the caller can say why.
 */
export async function runDownloadJob(input: {
  name: string;
  hostId?: number;
  run: (
    onProgress: (progress: { loaded: number; total?: number }) => void,
    signal: AbortSignal,
  ) => Promise<unknown>;
}): Promise<boolean> {
  const controller = new AbortController();
  const job = startFileJob({
    kind: "download",
    name: input.name,
    hostId: input.hostId,
    stop: () => controller.abort(),
  });
  try {
    await input.run(({ loaded, total }) => {
      if (controller.signal.aborted) return;
      job.update({
        progress:
          total !== undefined && total > 0
            ? { done: loaded, total, unit: "bytes" }
            : null,
      });
    }, controller.signal);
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
