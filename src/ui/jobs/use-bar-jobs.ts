import { useEffect, useState } from "react";
import { useAppJobs, type ClientJob } from "./index";
import { barJobs, nextBarChange } from "./job-text";

/**
 * The jobs the bottom bar shows right now, ticking when one should appear or
 * leave. `busy` is true while one runs, just finished or failed unseen.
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
  const { running, recent, failed } = barJobs(jobs, now);
  const job: ClientJob | undefined =
    failed[0] ??
    running.find((j) => j.state === "needs_answer") ??
    running[0] ??
    (phone ? undefined : recent[0]);
  return {
    jobs,
    running,
    failed,
    job,
    busy: running.length + recent.length + failed.length > 0,
  };
}
