import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { SyncIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

/** No spinner for things that finish faster than this, so they don't flash. */
export const BUSY_DELAY_MS = 300;

/** True once `busy` has stayed on for BUSY_DELAY_MS. */
export function useDelayedBusy(busy: boolean, delay = BUSY_DELAY_MS): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!busy) {
      setShown(false);
      return;
    }
    const timer = setTimeout(() => setShown(true), delay);
    return () => clearTimeout(timer);
  }, [busy, delay]);
  return busy && shown;
}

function useReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(
    () => typeof window !== "undefined" && !!window.matchMedia?.(query).matches,
  );
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return;
    const update = () => setReduced(list.matches);
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, []);
  return reduced;
}

/**
 * The loading spinner, one of the few things allowed to move. With reduced
 * motion on it is the label as plain text instead.
 */
export function Spinner({
  label,
  decorative = false,
  className,
}: {
  /** Read out, and shown in place of the spinner under reduced motion. */
  label?: string;
  /** The text is already shown beside it: hide it from screen readers and
   *  show nothing under reduced motion. */
  decorative?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const text = label ?? t("common.loading");
  const reduced = useReducedMotion();
  if (reduced && decorative) return null;
  if (reduced) {
    return (
      <span
        role="status"
        data-slot="spinner"
        className={cn("text-small text-fg-dim", className)}
      >
        {text}
      </span>
    );
  }
  return (
    <svg
      role={decorative ? undefined : "status"}
      aria-label={decorative ? undefined : text}
      aria-hidden={decorative || undefined}
      data-slot="spinner"
      data-motion=""
      viewBox="0 0 16 16"
      fill="none"
      className={cn("tmx-spinner size-icon shrink-0 text-fg-dim", className)}
    >
      <circle
        cx="8"
        cy="8"
        r="6.5"
        stroke="currentColor"
        strokeOpacity="0.3"
        strokeWidth="2"
      />
      <path
        d="M8 1.5a6.5 6.5 0 0 1 6.5 6.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function RefreshIcon({
  busy,
  className,
}: {
  busy: boolean;
  className?: string;
}) {
  const pending = useDelayedBusy(busy);
  return pending ? (
    <Spinner decorative className={className} />
  ) : (
    <SyncIcon aria-hidden="true" className={className} />
  );
}

/**
 * A progress bar. With a value it fills to that percent; without one it
 * runs a moving block until the work is done.
 */
export function ProgressBar({
  value,
  label,
  tone = "accent",
  className,
}: {
  /** 0 to 100, or undefined while the size is not known. */
  value?: number;
  label?: string;
  tone?: "accent" | "error";
  className?: string;
}) {
  const known = typeof value === "number" && Number.isFinite(value);
  const percent = known ? Math.min(100, Math.max(0, value)) : 0;
  const fill = tone === "error" ? "bg-error" : "bg-accent";
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={known ? Math.round(percent) : undefined}
      data-slot="progress-bar"
      data-motion=""
      className={cn("relative h-1 w-full overflow-hidden bg-hover", className)}
    >
      {known ? (
        <div className={cn("h-full", fill)} style={{ width: `${percent}%` }} />
      ) : (
        <div className={cn("tmx-progress-run h-full", fill)} />
      )}
    </div>
  );
}
