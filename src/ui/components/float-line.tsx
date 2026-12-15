import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * One line that floats at the top of a pane over its content, like a
 * terminal's "Connecting" or "Connection lost". It floats, so it has the
 * frame color, a line all around and a shadow. `below` opens under the line
 * in the same box, for a log.
 */
export function FloatLine({
  children,
  below,
  tone = "default",
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  below?: React.ReactNode;
  tone?: "default" | "error";
}) {
  return (
    <div
      data-area="float"
      className={cn(
        "flex max-h-full min-w-0 flex-col rounded-card line-box bg-frame text-normal text-fg shadow-menu",
        tone === "error" && "border-error",
        className,
      )}
      {...props}
    >
      <div className="flex min-h-control min-w-0 flex-wrap items-center gap-2 px-3 py-1">
        {children}
      </div>
      {below && (
        <div className="flex min-h-0 flex-col overflow-hidden line-t">
          {below}
        </div>
      )}
    </div>
  );
}

/** Covers a pane while files are dragged over it. */
export function DropHint({ children }: { children: React.ReactNode }) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center border-2 border-dashed border-focus bg-overlay"
    >
      <div className="flex items-center gap-2 rounded-card line-box bg-frame px-3 py-2 text-normal text-fg">
        {children}
      </div>
    </div>
  );
}

/** Marks a pane whose typing goes to other panes too. */
export function PaneMark({ tone = "warn" }: { tone?: "warn" | "focus" }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 z-40 border-2",
        tone === "warn" ? "border-warn" : "border-focus",
      )}
    />
  );
}
