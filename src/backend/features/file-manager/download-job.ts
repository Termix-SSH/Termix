import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { jobs } from "../../jobs/jobs.js";
import type { JobHandle } from "../../jobs/types.js";
import { speedLimits, transferIdOf } from "./speed-limit.js";

/** Quick downloads never reach the jobs list. */
const SHOW_AFTER_MS = 1000;

/**
 * The transfer id of a download. One the browser saves by itself (a GET link)
 * also becomes a job, so its progress, Stop and speed are in the jobs list.
 */
export function trackDownload(
  req: Request,
  res: Response,
  input: { userId: string; name: string; hostId?: number },
): string {
  const params = (req.method === "GET" ? req.query : req.body) ?? {};
  const id = transferIdOf(params.transfer) ?? randomUUID();
  if (req.method !== "GET") return id;

  const socket = res.socket;
  const from = socket?.bytesWritten ?? 0;
  let job: JobHandle | null = null;
  let last = { at: Date.now(), bytes: 0 };
  let speed = 0;
  const timer = setInterval(() => {
    // Still waiting for the host.
    if (!res.headersSent || res.statusCode >= 400) return;
    job ??= open();
    const bytes = (socket?.bytesWritten ?? from) - from;
    const now = Date.now();
    const rate = ((bytes - last.bytes) * 1000) / Math.max(1, now - last.at);
    speed = speed > 0 ? speed * 0.7 + rate * 0.3 : rate;
    last = { at: now, bytes };
    const total = Number(res.getHeader("content-length")) || 0;
    job.update({
      progress:
        total > 0
          ? { done: Math.min(bytes, total), total, unit: "bytes" }
          : null,
      bytesPerSecond: speed,
      etaSeconds:
        total > bytes && speed > 0 ? Math.round((total - bytes) / speed) : null,
    });
  }, SHOW_AFTER_MS);
  timer.unref?.();

  function open(): JobHandle {
    const handle = jobs.start({
      ownerId: input.userId,
      featureId: "file-manager",
      kind: "file-download",
      title: { key: "jobs.title.downloading", params: { name: input.name } },
      hostIds: input.hostId && input.hostId > 0 ? [input.hostId] : [],
      setSpeedLimit: (limit) => speedLimits.set(input.userId, id, limit),
      stop: () => void res.destroy(),
    });
    handle.update({ canLimitSpeed: true });
    return handle;
  }

  res.once("close", () => {
    clearInterval(timer);
    const partial = res.writableFinished && res.locals.partial === true;
    if (partial) job ??= open();
    if (!job) return;
    if (res.writableFinished)
      return job.done(partial ? { key: "jobs.detail.partlyUnread" } : null);
    // The browser shows its own download as cancelled or failed.
    job.stopped();
    jobs.seen(input.userId, job.id);
  });
  return id;
}
