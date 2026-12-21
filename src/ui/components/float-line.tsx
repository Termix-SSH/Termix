import * as React from "react";
import { cn } from "@/lib/utils";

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
