import { useEffect, useState } from "react";
import { useAppJobs, type ClientJob } from "./index";
import { barJobs, nextBarChange } from "./job-text";

/**
 * The jobs the bottom bar shows right now, ticking when one should appear or
 * leave. `busy` is true while one runs, just finished or ended badly unseen.
 */
export function useBarJobs(phone = false) {
  const jobs = useAppJobs();
  const [, tick] = useState(0);
  const now = Date.now();
  const next = nextBarChange(jobs, now);
  useEffect(() => {
    if (!next) return;
    const timer = window.setTimeout(
      () => tick((n) => n + 1),
      Math.max(0, next - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [next]);
  const { running, recent, failed: unseen } = barJobs(jobs, now);
  // A stopped job stays until opened, but it did not fail.
  const failed = unseen.filter((j) => j.state === "failed");
  /** The running one to show, also next to one that failed. */
  const active = running.find((j) => j.state === "needs_answer") ?? running[0];
  const job: ClientJob | undefined =
    failed[0] ?? active ?? unseen[0] ?? (phone ? undefined : recent[0]);
  return {
    jobs,
    running,
    failed,
    unseen,
    active,
    job,
    busy: running.length + recent.length + unseen.length > 0,
  };
}
