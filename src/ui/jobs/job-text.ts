type TranslateFn = (key: string, options?: Record<string, unknown>) => string;
import type { ClientJob } from "./store";

const UNITS = ["B", "KB", "MB", "GB", "TB"];

export function formatJobBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < UNITS.length - 1) {
    size /= 1024;
    unit++;
  }
  const text =
    size < 10 && unit > 0 ? size.toFixed(1) : String(Math.round(size));
  return `${text} ${UNITS[unit]}`;
}

function formatLeft(t: TranslateFn, seconds: number): string {
  if (seconds < 60)
    return t("jobs.left.seconds", { count: Math.max(1, seconds) });
  if (seconds < 3600) {
    return t("jobs.left.minutes", { count: Math.round(seconds / 60) });
  }
  return t("jobs.left.hours", { count: Math.round(seconds / 3600) });
}

export function jobTitle(t: TranslateFn, job: ClientJob): string {
  return t(job.title.key, job.title.params);
}

/** The one detail line: what is done, how long is left, or why it ended. */
export function jobDetail(t: TranslateFn, job: ClientJob): string | null {
  if (job.detail) return t(job.detail.key, job.detail.params);
  const { progress } = job;
  if (!progress || job.state !== "running") return null;
  let amount =
    progress.unit === "bytes"
      ? t("jobs.detail.bytes", {
          done: formatJobBytes(progress.done),
          total: formatJobBytes(progress.total),
        })
      : t("jobs.detail.items", { done: progress.done, total: progress.total });
  if (job.paused) return amount;
  if (job.bytesPerSecond && progress.unit === "bytes")
    amount = t("jobs.detail.withSpeed", {
      amount,
      speed: formatJobBytes(job.bytesPerSecond),
    });
  if (job.etaSeconds === null || job.etaSeconds === undefined) return amount;
  return t("jobs.detail.withLeft", {
    amount,
    left: formatLeft(t, job.etaSeconds),
  });
}

export const SHOW_AFTER_MS = 1000;
export const DONE_FOR_MS = 5000;

/**
 * What the bottom bar shows: running jobs after 1 second, so quick ones never
 * flash, a finished one for 5 seconds, and a failed or stopped one until its
 * owner opens it.
 */
export function barJobs(jobs: ClientJob[], now: number) {
  const running: ClientJob[] = [];
  const recent: ClientJob[] = [];
  const failed: ClientJob[] = [];
  for (const job of jobs) {
    const started = startOf(job);
    const ended = job.endedReceivedAt;
    if (ended === null) {
      if (now - started >= SHOW_AFTER_MS) running.push(job);
      continue;
    }
    const wasShown = ended - started >= SHOW_AFTER_MS;
    if (job.state === "done") {
      if (wasShown && now - ended < DONE_FOR_MS) recent.push(job);
      continue;
    }
    if (!job.seen) failed.push(job);
  }
  return { running, recent, failed };
}

/** The server's start time, but never later than when this window heard. */
function startOf(job: ClientJob): number {
  const server = Date.parse(job.startedAt);
  return Number.isFinite(server)
    ? Math.min(server, job.receivedAt)
    : job.receivedAt;
}

/** When the bar must look again: the next job to appear or leave. */
export function nextBarChange(jobs: ClientJob[], now: number): number | null {
  let next: number | null = null;
  const consider = (at: number) => {
    if (at > now && (next === null || at < next)) next = at;
  };
  for (const job of jobs) {
    if (job.endedReceivedAt === null) consider(startOf(job) + SHOW_AFTER_MS);
    else if (job.state === "done") consider(job.endedReceivedAt + DONE_FOR_MS);
  }
  return next;
}
