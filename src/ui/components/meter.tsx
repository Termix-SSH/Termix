import { cn } from "@/lib/utils";
import { usageBarColor } from "@/lib/usage-color";

/** A usage bar on the shared color ramp. */
export function Meter({
  percent,
  className,
}: {
  percent: number | null;
  className?: string;
}) {
  const clamped = percent === null ? 0 : Math.min(100, Math.max(0, percent));
  return (
    <div className={cn("h-1.5 w-full overflow-hidden bg-muted", className)}>
      <div
        className={cn("motion-meter h-full", usageBarColor(percent))}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
