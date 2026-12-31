import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface Fact {
  label: ReactNode;
  value: ReactNode;
  /** Addresses, paths and ids only. */
  mono?: boolean;
  key?: string;
}

/**
 * Name and value rows for a flush card: the name dim in the label column,
 * the value in normal text, one line between rows.
 */
export function Facts({
  facts,
  endLine = false,
  className,
}: {
  facts: Fact[];
  endLine?: boolean;
  className?: string;
}) {
  return (
    <dl data-slot="facts" className={cn("flex flex-col", className)}>
      {facts.map((fact, index) => (
        <div
          key={
            fact.key ?? (typeof fact.label === "string" ? fact.label : index)
          }
          className={cn(
            "flex min-h-row items-center gap-3 px-3 line-b",
            !endLine && "last:border-b-0",
          )}
        >
          <dt className="w-form-label shrink-0 truncate text-fg-dim">
            {fact.label}
          </dt>
          <dd
            className={cn("min-w-0 flex-1 truncate", fact.mono && "font-mono")}
            title={typeof fact.value === "string" ? fact.value : undefined}
          >
            {fact.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Readings side by side, each a dim caption over its value, wrapping on
 * narrow cards.
 */
export function StatStrip({
  stats,
  className,
}: {
  stats: { label: ReactNode; value: ReactNode; tone?: string; key?: string }[];
  className?: string;
}) {
  return (
    <dl
      data-slot="stat-strip"
      className={cn("flex flex-wrap gap-x-6 gap-y-2", className)}
    >
      {stats.map((stat, index) => (
        <div
          key={
            stat.key ?? (typeof stat.label === "string" ? stat.label : index)
          }
          className="flex min-w-0 flex-col"
        >
          <dt className="text-small text-fg-dim">{stat.label}</dt>
          <dd className={cn("truncate font-strong", stat.tone)}>
            {stat.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
