/**
 * Whether the user is dragging a line that resizes part of the window.
 * Terminals skip their fit while one runs and fit once when it ends, so a
 * drag never refits and resizes a remote shell on every frame.
 */
let active = 0;
const listeners = new Set<() => void>();

export function beginLayoutDrag(): void {
  active += 1;
}

export function endLayoutDrag(): void {
  if (active === 0) return;
  active -= 1;
  if (active > 0) return;
  for (const listener of [...listeners]) listener();
}

export function layoutDragging(): boolean {
  return active > 0;
}

/** Runs after the last running drag ends. Returns the unsubscribe. */
export function onLayoutDragEnd(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
