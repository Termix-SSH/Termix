import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { Spinner, useDelayedBusy } from "@/components/spinner";

/**
 * A view waiting on its first load. Shows nothing for the first 300 ms, so
 * quick loads don't flash, then the spinner and a short line.
 */
export function LoadingState({
  label,
  compact = false,
  className,
}: {
  label?: string;
  /** One inline line instead of the centered block. */
  compact?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const text = label ?? t("common.loading");
  const shown = useDelayedBusy(true);
  return (
    <div
      role="status"
      aria-label={text}
      data-slot="loading-state"
      className={cn(
        compact
          ? "flex items-center gap-2 px-3 py-2 text-normal text-fg-dim"
          : "flex flex-1 flex-col items-center justify-center gap-2 p-6 text-normal text-fg-dim",
        className,
      )}
    >
      {shown && (
        <>
          <Spinner decorative />
          <span aria-hidden>{text}</span>
        </>
      )}
    </div>
  );
}
