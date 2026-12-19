import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { BarButton } from "@/components/frame-kit";
import { JobProgress } from "@/components/job-progress";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/popover";
import { Button } from "@/components/button";
import { jobsStore, useAppJobs } from "./index";
import { barJobs, jobDetail, jobTitle, nextBarChange } from "./job-text";
import { useShellController } from "@/shell/controller/ShellControllerProvider";

export function JobsButton({ phone = false }: { phone?: boolean }) {
  const { t } = useTranslation();
  const { callbacks, hosts } = useShellController();
  const jobs = useAppJobs();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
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
  const job =
    failed[0] ??
    running.find((j) => j.state === "needs_answer") ??
    running[0] ??
    (!phone && recent[0]);
  const act = (
    id: string,
    action: "pause" | "resume" | "stop" | "seen" | "retry" | "cleanup",
  ) => {
    setError(false);
    void jobsStore()
      .act(id, action)
      .catch(() => setError(true));
  };
  if (!job && !open && jobs.length === 0) return null;
  const label = failed.length
    ? t("jobs.bar.failed", { count: failed.length })
    : running.length > 1
      ? t("jobs.bar.running", { count: running.length })
      : job
        ? jobTitle(t, job)
        : t("jobs.panel.title");
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) for (const j of failed) act(j.id, "seen");
      }}
    >
      <PopoverTrigger asChild>
        <BarButton tone={failed.length ? "error" : undefined}>
          {label}{" "}
          {job &&
            (job.state === "needs_answer"
              ? t("jobs.state.needs_answer")
              : job.state === "done"
                ? t("jobs.bar.done")
                : job.percent !== null && `${job.percent}%`)}
          {job && job.state === "running" && (
            <span className="w-control">
              <JobProgress percent={job.percent} label={label} />
            </span>
          )}
        </BarButton>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        aria-label={label}
        className="max-h-dialog overflow-y-auto"
      >
        {error && <p role="alert">{t("frame.jobActionFailed")}</p>}
        {jobs.map((j) => (
          <div key={j.id} className="py-2">
            <div>{jobTitle(t, j)}</div>
            <small>
              {t(`jobs.state.${j.paused ? "paused" : j.state}`)}{" "}
              {jobDetail(t, j)}
            </small>
            {j.state === "running" && (
              <JobProgress percent={j.percent} label={jobTitle(t, j)} />
            )}
            <div className="flex gap-1">
              {(["pause", "resume", "stop", "retry", "cleanup"] as const)
                .filter((action) => j.can[action])
                .map((action) => (
                  <Button
                    key={action}
                    size="sm"
                    variant="ghost"
                    onClick={() => act(j.id, action)}
                  >
                    {t(`jobs.action.${action}`)}
                  </Button>
                ))}
              {j.link && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const link = j.link!;
                    const host = hosts.list.find(
                      (h) => Number(h.id) === link.hostId,
                    );
                    if (host)
                      callbacks.openTab(host, link.tabType, {
                        data: link.data,
                      });
                    else if (!link.hostId)
                      callbacks.openSingletonTab(link.tabType, {
                        data: link.data,
                      });
                    setOpen(false);
                  }}
                >
                  {t("frame.open")}
                </Button>
              )}
            </div>
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}
