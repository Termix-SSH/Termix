import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  desktopUpdates,
  downloadProgressParts,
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

/** A bar with the percent, size and speed of a running update download. */
export function DesktopUpdateProgress({
  state,
}: {
  state: DesktopUpdateState;
}) {
  const { t } = useTranslation();
  const { percent, size, speed } = downloadProgressParts(state);
  const checking = percent >= 100 && !speed;
  const parts = checking
    ? [t("desktopUpdates.checkingDownload")]
    : [
        `${percent}%`,
        size && t("desktopUpdates.downloadedOf", size),
        speed && t("desktopUpdates.speed", { speed }),
      ].filter(Boolean);
  return (
    <div className="mt-1 flex w-full min-w-0 flex-col gap-1.5">
      <div
        role="progressbar"
        aria-label={t("desktopUpdates.downloadProgress")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1.5 w-full overflow-hidden bg-muted"
      >
        <div
          className="h-full bg-primary transition-[width] duration-300"
          style={{ width: `${percent}%` }}
        />
      </div>
      <span className="text-xs tabular-nums text-muted-foreground">
        {parts.join(" | ")}
      </span>
    </div>
  );
}

/** Desktop only: tells the user about a new version and installs it. */
export function DesktopUpdateToasts() {
  const { t } = useTranslation();
  const state = useDesktopUpdate();
  const shown = useRef<string | null>(null);
  const progressShown = useRef(false);
  const progressClosed = useRef(false);

  useEffect(() => {
    if (state && showsDownloadProgress(state)) {
      if (progressClosed.current) return;
      progressShown.current = true;
      // Same id as the other toasts, so clear what this one doesn't use.
      toast(t("desktopUpdates.downloading", { version: state.version }), {
        id: TOAST_ID,
        duration: Infinity,
        description: <DesktopUpdateProgress state={state} />,
        action: undefined,
        cancel: undefined,
        onDismiss: () => {
          progressClosed.current = true;
        },
      });
      return;
    }
    progressClosed.current = false;
    const hadProgress = progressShown.current;
    progressShown.current = false;
    if (hadProgress && state?.status === "error") {
      toast.error(t("desktopUpdates.downloadFailed"), {
        id: TOAST_ID,
        duration: 10_000,
        description: state.error ?? undefined,
        onDismiss: undefined,
      });
      return;
    }

    const kind = updateToastFor(state);
    const key = `${kind}:${state?.version}`;
    if (!state || !kind || shown.current === key || readLater() === key) {
      if (hadProgress) toast.dismiss(TOAST_ID);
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
