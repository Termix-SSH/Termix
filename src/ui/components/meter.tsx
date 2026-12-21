import { cn } from "@/lib/utils";

/** The state a usage percent is in: ok, then warn from 75, error from 90. */
export function meterTone(
  percent: number | null,
): "ok" | "warn" | "error" | "none" {
  if (percent === null) return "none";
  if (percent >= 90) return "error";
  if (percent >= 75) return "warn";
  return "ok";
}

const FILL = {
  ok: "bg-ok",
  warn: "bg-warn",
  error: "bg-error",
  none: "bg-fg-dim",
} as const;

/**
 * A usage bar with a muted track and a status or accent fill.
 * With a label it shows the label and the value above the bar.
 */
export function Meter({
  percent,
  fill = "status",
  label,
  name,
  value,
  className,
}: {
  percent: number | null;
  fill?: "status" | "accent";
  label?: string;
  /**
   * What a screen reader hears when there is no label. Without either, or
   * without a value, the bar is only decoration next to text that says it.
   */
  name?: string;
  /** Text for the value, like "3.1 of 8 GB". Defaults to the percent. */
  value?: string;
  className?: string;
}) {
  const clamped = percent === null ? 0 : Math.min(100, Math.max(0, percent));
  const spoken = label ?? name;
  const bar = (
    <div
      {...(spoken && percent !== null
        ? {
            role: "meter",
            "aria-label": spoken,
            "aria-valuemin": 0,
            "aria-valuemax": 100,
            "aria-valuenow": Math.round(clamped),
          }
        : { "aria-hidden": true })}
      data-slot="meter"
      className={cn(
        "h-1 w-full overflow-hidden rounded-pill bg-hover",
        !label && className,
      )}
    >
      <div
        className={cn(
          "h-full",
          fill === "accent" ? "bg-accent" : FILL[meterTone(percent)],
        )}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
  if (!label) return bar;
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <div className="flex items-baseline justify-between gap-2 text-small">
        <span className="text-fg-dim">{label}</span>
        <span className="font-mono text-fg">
          {value ?? (percent === null ? "-" : `${Math.round(clamped)}%`)}
        </span>
      </div>
      {bar}
    </div>
  );
}
