import { createListeners } from "@/lib/listeners";

/**
 * Whether the user is dragging a line that resizes part of the window.
 * Terminals skip their fit while one runs and fit once when it ends, so a
 * drag never refits and resizes a remote shell on every frame.
 */
let active = 0;
const listeners = createListeners();

export function beginLayoutDrag(): void {
  active += 1;
}

export function endLayoutDrag(): void {
  if (active === 0) return;
  active -= 1;
  if (active > 0) return;
  listeners.emit();
}

export function layoutDragging(): boolean {
  return active > 0;
}

/** Runs after the last running drag ends. Returns the unsubscribe. */
export const onLayoutDragEnd = listeners.subscribe;
