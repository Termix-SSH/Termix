import * as React from "react";
import { cn } from "@/lib/utils";

export interface ViewTab<T extends string> {
  id: T;
  label: string;
  /** Small count after the label. */
  count?: number;
}

/**
 * A small row of views inside one tool, like Containers | Stacks | Images.
 * It sits at the start of an action row. The view in front uses the
 * selected color; the others look like ghost buttons.
 */
export function ViewTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  className,
}: {
  tabs: ViewTab<NoInfer<T>>[];
  value: T;
  onChange: (id: NoInfer<T>) => void;
  label: string;
  className?: string;
}) {
  const refs = React.useRef(new Map<T, HTMLButtonElement>());
  const move = (step: number) => {
    const index = tabs.findIndex((tab) => tab.id === value);
    const next = tabs[(index + step + tabs.length) % tabs.length];
    if (!next) return;
    onChange(next.id);
    refs.current.get(next.id)?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={label}
      data-slot="view-tabs"
      className={cn("flex min-w-0 shrink-0 items-center gap-1", className)}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight") move(1);
        else if (event.key === "ArrowLeft") move(-1);
        else return;
        event.preventDefault();
      }}
    >
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            ref={(node) => {
              if (node) refs.current.set(tab.id, node);
              else refs.current.delete(tab.id);
            }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(tab.id)}
            className={cn(
              "inline-flex h-control shrink-0 items-center gap-1 rounded-control px-2 text-normal outline-none focus-visible:bg-hover pointer-coarse:min-h-touch",
              active
                ? "bg-selected text-selected-fg"
                : "text-fg-dim hover:bg-hover hover:text-fg",
            )}
          >
            {tab.label}
            {tab.count !== undefined && (
              <span className="text-small tabular-nums">{tab.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
