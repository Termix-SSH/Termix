import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Dense key/value row used across metric and manager cards. */
export function StatRow({
  label,
  value,
  mono = false,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  mono?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 py-1 text-small",
        className,
      )}
    >
      <span className="shrink-0 text-fg-dim">{label}</span>
      <span
        className={cn(
          "min-w-0 truncate text-right font-strong",
          mono && "font-mono",
        )}
      >
        {value}
      </span>
    </div>
  );
}

/** A compact stacked stat: caption over a value. */
export function MiniStat({
  caption,
  value,
  valueClassName,
  className,
}: {
  caption: ReactNode;
  value: ReactNode;
  valueClassName?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <span className="text-small text-fg-dim">{caption}</span>
      <span className={cn("text-normal font-strong", valueClassName)}>
        {value}
      </span>
    </div>
  );
}
