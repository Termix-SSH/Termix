import type * as React from "react";

type RowEvent<E> = E & { currentTarget: HTMLElement; target: EventTarget };

/** Menus and dialogs a row opens are in a portal; their events are not its own. */
function onRow(event: RowEvent<React.SyntheticEvent>): boolean {
  return event.currentTarget.contains(event.target as Node);
}

/**
 * Moves the focus to the next row, or the one before, so it isn't lost when
 * this row goes. Only when the focus is on this row.
 */
export function focusNextRow(row: HTMLElement): void {
  if (!row.contains(document.activeElement)) return;
  for (const side of [row.nextElementSibling, row.previousElementSibling]) {
    const target = side?.matches("[tabindex], button")
      ? (side as HTMLElement)
      : side?.querySelector<HTMLElement>("button, [tabindex]");
    if (target) return target.focus();
  }
}

type RowProps = Pick<
  React.HTMLAttributes<HTMLElement>,
  "onMouseDown" | "onMouseUp" | "onAuxClick" | "onKeyDown" | "aria-keyshortcuts"
>;

/** Middle click closes a tab or a row of something open. Spread on it. */
export function middleClickClose(onClose?: () => void): RowProps {
  if (!onClose) return {};
  // Cancelling the press stops autoscroll on Windows, and cancelling the
  // release stops the paste on Linux.
  const middle = (event: RowEvent<React.MouseEvent>) => {
    if (event.button !== 1 || !onRow(event)) return false;
    event.preventDefault();
    return true;
  };
  return {
    onMouseDown: (event: React.MouseEvent<HTMLElement>) => void middle(event),
    onMouseUp: (event: React.MouseEvent<HTMLElement>) => void middle(event),
    onAuxClick: (event: React.MouseEvent<HTMLElement>) => {
      if (!middle(event)) return;
      event.stopPropagation();
      focusNextRow(event.currentTarget);
      onClose();
    },
  };
}

/** Middle click and the Delete key close the row. */
export function closeRowProps(onClose?: () => void): RowProps {
  if (!onClose) return {};
  return {
    ...middleClickClose(onClose),
    "aria-keyshortcuts": "Delete",
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key !== "Delete" || event.defaultPrevented || !onRow(event))
        return;
      // A name being typed in the row keeps its Delete key.
      if ((event.target as Element).matches("input, textarea")) return;
      event.preventDefault();
      event.stopPropagation();
      focusNextRow(event.currentTarget);
      onClose();
    },
  };
}
