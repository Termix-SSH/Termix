import * as React from "react";
import { inlineSign, isRtl } from "@/i18n/direction";
import { cn } from "@/lib/utils";
import { beginLayoutDrag, endLayoutDrag } from "@/lib/layout-drag";

/**
 * Drag to resize two panes. It sits on top of the line the pane already
 * draws and adds no line or gap of its own; hover and drag show the accent
 * over the line. Put it inside the pane whose left or top line it moves;
 * that pane needs `relative`. Moves reach `onResize` at most once a frame,
 * and terminals wait with their fit until the drag ends.
 */
export function SplitHandle({
  orientation = "vertical",
  label,
  title,
  onResize,
  onResizeStart,
  onResizeEnd,
  onDoubleClick,
  className,
}: {
  /** Vertical: the line runs top to bottom between side by side panes. */
  orientation?: "vertical" | "horizontal";
  label: string;
  /** Tooltip, like a hint that a double click resets the size. */
  title?: string;
  /** Pixels moved since the last call; positive is right or down. */
  onResize: (delta: number) => void;
  onResizeStart?: () => void;
  onResizeEnd?: () => void;
  onDoubleClick?: () => void;
  className?: string;
}) {
  const last = React.useRef<number | null>(null);
  const pending = React.useRef(0);
  const frame = React.useRef(0);
  const [dragging, setDragging] = React.useState(false);
  const vertical = orientation === "vertical";
  const handle = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const element = handle.current;
    const track = element?.parentElement?.parentElement;
    if (!element || !track) return;
    const reportPosition = () => {
      const box = element.getBoundingClientRect();
      const bounds = track.getBoundingClientRect();
      const offset = vertical
        ? box.left + box.width / 2 - bounds.left
        : box.top + box.height / 2 - bounds.top;
      const length = vertical ? bounds.width : bounds.height;
      const percent = length ? Math.round((100 * offset) / length) : 0;
      element.setAttribute(
        "aria-valuenow",
        String(Math.max(0, Math.min(100, percent))),
      );
    };
    reportPosition();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reportPosition);
    observer.observe(track);
    for (const pane of track.children) observer.observe(pane);
    return () => observer.disconnect();
  }, [vertical]);
  const resize = React.useRef(onResize);
  resize.current = onResize;

  const flush = () => {
    frame.current = 0;
    const delta = pending.current;
    pending.current = 0;
    if (delta !== 0) resize.current(delta);
  };

  const finish = () => {
    if (last.current === null) return;
    last.current = null;
    if (frame.current) cancelAnimationFrame(frame.current);
    flush();
    setDragging(false);
    endLayoutDrag();
    onResizeEnd?.();
  };

  // A handle removed mid drag still ends it, so terminals fit again.
  const finishRef = React.useRef(finish);
  finishRef.current = finish;
  React.useEffect(() => () => finishRef.current(), []);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    last.current = vertical ? event.clientX : event.clientY;
    pending.current = 0;
    setDragging(true);
    beginLayoutDrag();
    onResizeStart?.();
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (last.current === null) return;
    const at = vertical ? event.clientX : event.clientY;
    const delta = (at - last.current) * (vertical ? inlineSign() : 1);
    if (delta === 0) return;
    last.current = at;
    pending.current += delta;
    if (!frame.current) frame.current = requestAnimationFrame(flush);
  };
  const stop = (event: React.PointerEvent<HTMLDivElement>) => {
    if (last.current === null) return;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    finish();
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const [before, after] = isRtl()
      ? ["ArrowRight", "ArrowLeft"]
      : ["ArrowLeft", "ArrowRight"];
    const back = vertical ? before : "ArrowUp";
    const forward = vertical ? after : "ArrowDown";
    if (event.key !== back && event.key !== forward) return;
    event.preventDefault();
    const step = event.shiftKey ? 40 : 10;
    onResize(event.key === forward ? step : -step);
    onResizeEnd?.();
  };

  return (
    <div
      ref={handle}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      title={title}
      data-slot="split-handle"
      data-dragging={dragging || undefined}
      data-motion=""
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={finish}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      className={cn(
        "group/handle absolute z-10 flex touch-none justify-center outline-none",
        vertical
          ? "inset-y-0 -inset-s-1 w-2 cursor-col-resize"
          : "inset-x-0 -top-1 h-2 cursor-row-resize flex-col",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "pointer-events-none group-hover/handle:bg-accent group-focus-visible/handle:bg-focus group-data-dragging/handle:bg-accent",
          vertical ? "h-full w-1" : "h-1 w-full",
        )}
      />
    </div>
  );
}
