import type { KeyboardEvent } from "react";

const JUMP_MS = 5000;

export interface PlayerKeyActions {
  toggle: () => void;
  seekBy: (ms: number) => void;
  /** Not there for a recording that takes no notes. */
  notes?: { add: () => void; step: (direction: 1 | -1) => void };
}

/** What a key does while the player has the keyboard. */
function keyAction(
  event: KeyboardEvent,
  actions: PlayerKeyActions,
): (() => void) | undefined {
  const target = event.target as HTMLElement;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (target.closest("input, textarea, [role=menu], [role=listbox]")) return;
  const { notes } = actions;
  if (event.key === " ") {
    // A focused button or row does its own thing with space.
    return target.closest("[role=slider]") ||
      !target.closest("button, [data-slot=list-row]")
      ? actions.toggle
      : undefined;
  }
  const direction =
    event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
  if (direction) {
    if (event.shiftKey && notes) return () => notes.step(direction);
    return () => actions.seekBy(direction * JUMP_MS);
  }
  if (notes && event.key.toLowerCase() === "n") return notes.add;
}

export function playerKeyDown(
  event: KeyboardEvent,
  actions: PlayerKeyActions,
): void {
  const action = keyAction(event, actions);
  if (!action) return;
  action();
  // Not stopped: the app has to see the key, or Shift, arrow, Shift reads as
  // the double Shift that opens search.
  event.preventDefault();
}
