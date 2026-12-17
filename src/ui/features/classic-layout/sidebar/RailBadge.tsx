import { kit } from "@/components/kit-looks";
/**
 * The count a rail item shows on its icon. Each badge is its own component so
 * the item's useBadge hook runs once per render of a stable element.
 */
export function RailBadge({
  useBadge,
  variant = "count",
  className = "",
}: {
  useBadge: () => number | null | undefined;
  variant?: "count" | "dot";
  className?: string;
}) {
  const count = useBadge();
  if (!count || count <= 0) return null;
  if (variant === "dot") {
    return (
      <span
        className={`absolute size-2 rounded-pill ${kit.accentFill} ${className}`}
      />
    );
  }
  return (
    <span
      className={`absolute min-w-icon h-4 px-1 rounded-pill text-small font-strong text-center text-selected-fg tabular-nums ${kit.selected} ${className}`}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

export type RailStatusTone = "ok" | "warning" | "error";

const TONES: Record<RailStatusTone, string> = {
  ok: kit.okFill,
  warning: kit.warnFill,
  error: kit.errorFill,
};

/** A small colored dot for a rail item that reports a state, like sync. */
export function RailStatus({
  useStatus,
  className = "",
}: {
  useStatus: () => RailStatusTone | null | undefined;
  className?: string;
}) {
  const tone = useStatus();
  if (!tone || !TONES[tone]) return null;
  return (
    <span
      data-tone={tone}
      className={`absolute size-2 rounded-pill ${TONES[tone]} ${className}`}
    />
  );
}
