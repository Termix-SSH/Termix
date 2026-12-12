/**
 * tmux draws on the alternate screen, which has no scrollback, so selecting
 * all in the terminal only gets the lines on screen. When everything on that
 * screen is selected, the pane's whole history is fetched from tmux and
 * copied in its place, as long as the selection stays the same.
 */

interface SelectionPosition {
  start: { x: number; y: number };
  end: { x: number; y: number };
}

/** Whether the whole alternate screen is selected, as select all does. */
export function isWholeAltScreenSelected(
  bufferType: string,
  position: SelectionPosition | undefined,
  lines: number,
): boolean {
  if (bufferType !== "alternate" || !position || lines <= 0) return false;
  return (
    position.start.x === 0 &&
    position.start.y === 0 &&
    position.end.y >= lines - 1
  );
}

export interface FullCopy {
  /** The terminal's selection the history stands in for. */
  selection: string;
  text: string;
}

/** The text to copy for a selection: tmux's history when it stands in for it. */
export function textForCopy(full: FullCopy | null, selection: string): string {
  return full && selection && full.selection === selection
    ? full.text
    : selection;
}
