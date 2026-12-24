import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/spinner";
import { useDelayedBusy } from "@/components/use-delayed-busy";

/**
 * A view waiting on its first load. The label appears immediately, with a
 * spinner after 300 ms.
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
      {shown && <Spinner decorative />}
      <span aria-hidden>{text}</span>
    </div>
  );
}
