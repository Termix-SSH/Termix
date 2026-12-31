import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { ProgressBar } from "@/components/spinner";
import { getColdBoot, subscribeColdBoot } from "@/plugin-host/frames/cold-boot";

/** Fewer cold plugins than this fill in quietly. */
const COLD_STAGE_MIN = 5;

/**
 * Plugin start progress under the app's loading screen, on a first run on
 * a browser or device with nothing cached.
 */
export function BootProgress() {
  const { t } = useTranslation();
  const boot = useSyncExternalStore(subscribeColdBoot, getColdBoot);
  if (boot.total < COLD_STAGE_MIN || boot.done >= boot.total) return null;
  const title = t("plugins.firstLoad.title");
  return (
    <div className="flex w-menu max-w-full flex-col items-center gap-2 text-center text-small text-fg-dim">
      <p>{title}</p>
      <ProgressBar value={(boot.done / boot.total) * 100} label={title} />
      <p>
        {t("plugins.firstLoad.progress", {
          done: boot.done,
          total: boot.total,
        })}
      </p>
    </div>
  );
}
