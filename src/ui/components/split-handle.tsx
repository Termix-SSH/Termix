import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Drag to resize two panes. It sits on top of the line the pane already
 * draws and adds no line or gap of its own. Put it inside the pane whose
 * left or top line it moves; that pane needs `relative`.
 */
export function SplitHandle({
  orientation = "vertical",
  label,
  onResize,
  onResizeEnd,
  className,
}: {
  /** Vertical: the line runs top to bottom between side by side panes. */
  orientation?: "vertical" | "horizontal";
  label: string;
  /** Pixels moved since the last call; positive is right or down. */
  onResize: (delta: number) => void;
  onResizeEnd?: () => void;
  className?: string;
}) {
  const last = React.useRef<number | null>(null);
  const vertical = orientation === "vertical";

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    last.current = vertical ? event.clientX : event.clientY;
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (last.current === null) return;
    const at = vertical ? event.clientX : event.clientY;
    const delta = at - last.current;
    if (delta !== 0) {
      last.current = at;
      onResize(delta);
    }
  };
  const stop = (event: React.PointerEvent<HTMLDivElement>) => {
    if (last.current === null) return;
    last.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
    onResizeEnd?.();
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const back = vertical ? "ArrowLeft" : "ArrowUp";
    const forward = vertical ? "ArrowRight" : "ArrowDown";
    if (event.key !== back && event.key !== forward) return;
    event.preventDefault();
    const step = event.shiftKey ? 40 : 10;
    onResize(event.key === forward ? step : -step);
    onResizeEnd?.();
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      data-slot="split-handle"
      data-motion=""
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={stop}
      onPointerCancel={stop}
      onKeyDown={onKeyDown}
      className={cn(
        "absolute z-10 touch-none outline-none focus-visible:bg-focus",
        vertical
          ? "inset-y-0 -left-1 w-2 cursor-col-resize"
          : "inset-x-0 -top-1 h-2 cursor-row-resize",
        className,
      )}
    />
  );
}
