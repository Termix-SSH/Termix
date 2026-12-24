import { useEffect, useRef, type RefObject } from "react";
import type React from "react";

/** The ring on the current file, only while the keyboard is in use. */
export const ACTIVE_RING =
  "[[role=grid]:focus-visible_&]:outline-2 [[role=grid]:focus-visible_&]:-outline-offset-2 [[role=grid]:focus-visible_&]:outline-focus";

/** Ids for the cells of a grid, so the box with the focus can point at one. */
export function gridRowIds(prefix: string, columns: number) {
  return {
    cell: (index: number) => `${prefix}-${index}`,
    row: (index: number) => Math.floor(index / Math.max(1, columns)),
  };
}

/** Steps for Home, End and the page keys. */
export function pageSteps(
  box: HTMLElement,
  count: number,
  columns: number,
): Record<string, number> {
  const row =
    box.querySelector<HTMLElement>("[data-index]")?.offsetHeight || 32;
  const page = Math.max(1, Math.floor(box.clientHeight / row) - 1) * columns;
  return { Home: -count, End: count, PageUp: -page, PageDown: page };
}

/**
 * The menu key and Shift+F10 fire on the box that has the focus, not on the
 * current file. Answers the event moved to that file, or null for a real
 * right click.
 */
export function keyboardMenuPoint(
  event: React.MouseEvent,
  cellId: string,
): React.MouseEvent | null {
  const touch = (event.nativeEvent as PointerEvent).pointerType === "touch";
  if (event.target !== event.currentTarget || event.button === 2) return null;
  if (event.ctrlKey || touch) return null;
  const box = document.getElementById(cellId)?.getBoundingClientRect();
  if (!box) return null;
  return {
    preventDefault: () => event.preventDefault(),
    stopPropagation: () => event.stopPropagation(),
    clientX: box.left + Math.min(box.width / 2, 48),
    clientY: box.top + box.height / 2,
  } as React.MouseEvent;
}

/** Puts the focus back on the list once an inline name field closes. */
export function useFocusBack(
  box: RefObject<HTMLElement | null>,
  open: boolean,
) {
  const was = useRef(open);
  useEffect(() => {
    if (was.current && !open && document.activeElement === document.body)
      box.current?.focus({ preventScroll: true });
    was.current = open;
  }, [box, open]);
}
