/**
 * Inputs, selects and text areas share one box: the content color, the
 * line, the control corner and height. Focus and errors change only the
 * line's color.
 */
export const fieldClass =
  "w-full min-w-0 rounded-control line-box bg-content px-2 text-normal text-fg outline-none placeholder:text-fg-dim focus-visible:border-focus aria-invalid:border-error disabled:cursor-not-allowed disabled:text-fg-dim";

export const fieldHeightClass = "h-control pointer-coarse:min-h-touch";
