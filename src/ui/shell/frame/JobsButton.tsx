import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { BarButton } from "@/components/frame-kit";
import { JobProgress } from "@/components/job-progress";
import { Popover, PopoverTrigger } from "@/components/popover";
import { Button, IconButton } from "@/components/button";
import { BarMenu, BarMenuEntry } from "@/components/bar-menu";
import { AlertIcon, SyncIcon } from "@/components/icons";
import { jobsStore, type ClientJob } from "@/jobs";
import { jobDetail, jobTitle } from "@/jobs/job-text";
import { useBarJobs } from "@/jobs/use-bar-jobs";
import { invokeAction } from "@/registry/action-registry";
import { useShell } from "@/shell/controller/shell-context";

const JobSpeed = lazy(() => import("./JobSpeed"));

type JobAction = "pause" | "resume" | "stop" | "seen" | "retry" | "cleanup";

/** The open jobs menu and its trigger, shared by the bar and the indicator. */
function useJobsMenu(phone = false) {
  const { t } = useTranslation();
  const state = useBarJobs(phone);
  const { running, failed, unseen, job } = state;
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  const act = (id: string, action: JobAction) => {
    setError(false);
    void jobsStore()
      .act(id, action)
      .catch(() => setError(true));
  };
  const label = failed.length
    ? t("jobs.bar.failed", { count: failed.length })
    : running.length > 1
      ? t("jobs.bar.running", { count: running.length })
      : job
        ? jobTitle(t, job)
        : t("jobs.panel.title");
  const onOpenChange = (value: boolean) => {
    setOpen(value);
    if (value) for (const j of unseen) act(j.id, "seen");
  };
  const failedAct = () => setError(true);
  return {
    ...state,
    open,
    setOpen,
    onOpenChange,
    error,
    act,
    failedAct,
    label,
  };
}

function JobsMenu({
  menu,
  align,
}: {
  menu: ReturnType<typeof useJobsMenu>;
  align: "start" | "end";
}) {
  const { t } = useTranslation();
  const callbacks = useShell((shell) => shell.callbacks);
  const hosts = useShell((shell) => shell.hosts);
  const openLink = (j: ClientJob) => {
    const link = j.link!;
    const host = hosts.list.find((h) => Number(h.id) === link.hostId);
    // A new object, so a tab that is open already sees the second click too.
    const data = link.data && { ...link.data };
    if (link.action) void invokeAction(link.action, data);
    else if (host) callbacks.openTab(host, link.tabType, { data });
    else if (!link.hostId) callbacks.openSingletonTab(link.tabType, { data });
    menu.setOpen(false);
  };
  return (
    <BarMenu label={menu.label} align={align} wide>
      {menu.error && (
        <p role="alert" className="px-2 py-1 text-error">
          {t("frame.jobActionFailed")}
        </p>
      )}
      {menu.jobs.map((j) => {
        const detail = jobDetail(t, j);
        const state = t(`jobs.state.${j.paused ? "paused" : j.state}`);
        return (
          <BarMenuEntry
            key={j.id}
            title={jobTitle(t, j)}
            detail={detail ? `${state}, ${detail}` : state}
            wrapDetail={j.state === "failed"}
            progress={
              j.state === "running" && (
                <JobProgress percent={j.percent} label={jobTitle(t, j)} />
              )
            }
            actions={
              <>
                {j.state === "running" && j.speedLimit !== undefined && (
                  <Suspense fallback={null}>
                    <JobSpeed job={j} onError={menu.failedAct} />
                  </Suspense>
                )}
                {(["pause", "resume", "stop", "retry", "cleanup"] as const)
                  .filter((action) => j.can[action])
                  .map((action) => (
                    <Button
                      key={action}
                      size="sm"
                      variant="ghost"
                      onClick={() => menu.act(j.id, action)}
                    >
                      {t(`jobs.action.${action}`)}
                    </Button>
                  ))}
                {j.link && (
                  <Button size="sm" variant="ghost" onClick={() => openLink(j)}>
                    {t("frame.open")}
                  </Button>
                )}
              </>
            }
          />
        );
      })}
    </BarMenu>
  );
}

/** Says when a job starts, asks something or ends, never its percent. */
export function JobsStatus() {
  const { t } = useTranslation();
  const { job } = useBarJobs();
  return (
    <span role="status" className="sr-only">
      {job &&
        `${jobTitle(t, job)}, ${t(`jobs.state.${job.paused ? "paused" : job.state}`)}`}
    </span>
  );
}

/** What follows a job's name in the bar. The label of a failed one says it. */
function barState(t: (key: string) => string, job: ClientJob): string | null {
  if (job.state === "needs_answer" || job.state === "stopped")
    return t(`jobs.state.${job.state}`);
  if (job.state === "done") return t("jobs.bar.done");
  if (job.state !== "running" || job.percent === null) return null;
  return `${job.percent}%`;
}

/** Jobs in the bottom bar: the front job, its progress, and the jobs menu. */
export function JobsButton({ phone = false }: { phone?: boolean }) {
  const { t } = useTranslation();
  const menu = useJobsMenu(phone);
  const { job, active, failed, label } = menu;
  if (!job && !menu.open && menu.jobs.length === 0) return null;
  const shown = active ?? job;
  return (
    <Popover open={menu.open} onOpenChange={menu.onOpenChange}>
      <PopoverTrigger asChild>
        <BarButton tone={failed.length ? "error" : undefined}>
          {label}
          {active && failed.length > 0 && ` | ${jobTitle(t, active)}`}{" "}
          {shown && barState(t, shown)}
          {shown?.state === "running" && (
            <span className="w-control">
              <JobProgress percent={shown.percent} label={jobTitle(t, shown)} />
            </span>
          )}
        </BarButton>
      </PopoverTrigger>
      <JobsMenu menu={menu} align="end" />
    </Popover>
  );
}

/**
 * With the bottom bar hidden, a job that runs or failed still shows: a
 * small button in the sidebar foot that opens the same jobs menu.
 */
export function JobsIndicator() {
  const menu = useJobsMenu();
  const { job, failed, label } = menu;
  if (!job && !menu.open) return null;
  return (
    <Popover open={menu.open} onOpenChange={menu.onOpenChange}>
      <PopoverTrigger asChild>
        <IconButton
          label={label}
          data-testid="jobs-indicator"
          className={
            failed.length
              ? "text-error hover:text-error"
              : "text-link hover:text-link"
          }
        >
          {failed.length ? <AlertIcon /> : <SyncIcon />}
        </IconButton>
      </PopoverTrigger>
      <JobsMenu menu={menu} align="start" />
    </Popover>
  );
}
