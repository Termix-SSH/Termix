import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { jobsStore, type LocalJobHandle } from "@/jobs";
import {
  desktopUpdates,
  showsDownloadProgress,
  updateToastFor,
  useDesktopUpdate,
  type DesktopUpdateState,
} from "@/lib/desktop-updates";

const TOAST_ID = "desktop-update";
const LATER_KEY = "termix-desktop-update-later";

function readLater(): string | null {
  try {
    return localStorage.getItem(LATER_KEY);
  } catch {
    return null;
  }
}

function saveLater(value: string) {
  try {
    localStorage.setItem(LATER_KEY, value);
  } catch {
    // Only means the toast comes back next launch.
  }
}

/** The download as a job in the bottom bar, like every other long task. */
function downloadJobPatch(state: DesktopUpdateState) {
  const percent = Math.min(100, Math.max(0, Math.round(state.progress ?? 0)));
  const total = state.total ?? 0;
  return {
    percent,
    progress:
      total > 0
        ? { done: state.transferred ?? 0, total, unit: "bytes" as const }
        : null,
  };
}

/** Desktop only: tells the user about a new version and installs it. */
export function DesktopUpdateToasts() {
  const { t } = useTranslation();
  const state = useDesktopUpdate();
  const shown = useRef<string | null>(null);
  const job = useRef<LocalJobHandle | null>(null);

  useEffect(() => {
    if (state && showsDownloadProgress(state)) {
      if (!job.current) {
        toast.dismiss(TOAST_ID);
        job.current = jobsStore().startLocal({
          kind: "desktop-update",
          title: {
            key: "jobs.title.desktopUpdate",
            params: { version: state.version ?? "" },
          },
        });
      }
      job.current.update(downloadJobPatch(state));
      return;
    }
    const running = job.current;
    job.current = null;
    if (running) {
      if (state?.status === "error") {
        running.fail({ key: "jobs.detail.downloadFailed" });
        return;
      }
      running.done();
    }

    const kind = updateToastFor(state);
    const key = `${kind}:${state?.version}`;
    if (!state || !kind || shown.current === key || readLater() === key) {
      return;
    }
    shown.current = key;

    const version = state.version;
    const later = {
      label: t("desktopUpdates.later"),
      onClick: () => saveLater(key),
    };

    if (kind === "ready") {
      toast(t("desktopUpdates.ready", { version }), {
        id: TOAST_ID,
        duration: Infinity,
        description: t("desktopUpdates.readyHint"),
        onDismiss: undefined,
        action: {
          label: t("desktopUpdates.restart"),
          onClick: () => void desktopUpdates()?.install(),
        },
        cancel: later,
      });
    } else if (kind === "prompt") {
      toast(t("desktopUpdates.available", { version }), {
        id: TOAST_ID,
        duration: Infinity,
        action: {
          label: t("desktopUpdates.download"),
          onClick: () => void desktopUpdates()?.download(),
        },
        cancel: later,
      });
    } else {
      const url = state.releaseUrl;
      toast(t("desktopUpdates.available", { version }), {
        id: TOAST_ID,
        duration: Infinity,
        description: t("desktopUpdates.manualHint"),
        action: {
          label: t("desktopUpdates.download"),
          onClick: () => {
            if (url) window.open(url, "_blank", "noopener,noreferrer");
          },
        },
        cancel: later,
      });
    }
  }, [state, t]);

  return null;
}
