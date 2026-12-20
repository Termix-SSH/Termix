import type React from "react";
import { cn } from "@/lib/utils";

import { kit } from "@/components/kit-looks";
interface PaneResizeHandleProps {
  label: string;
  onMouseDown: (event: React.MouseEvent) => void;
  onDoubleClick?: () => void;
  active?: boolean;
}

/**
 * Drag handle between two side by side panes. It takes no width and draws no
 * line; it sits on the line the pane to its right already draws. Double click
 * resets the width.
 */
export function PaneResizeHandle({
  label,
  onMouseDown,
  onDoubleClick,
  active = false,
}: PaneResizeHandleProps) {
  return (
    <div className="relative hidden w-0 shrink-0 md:block">
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={label}
        title={label}
        data-pane-resize-handle
        data-active={active || undefined}
        onMouseDown={onMouseDown}
        onDoubleClick={onDoubleClick}
        className={cn(
          "absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize",
          active && kit.focusFill,
        )}
      />
    </div>
  );
}
