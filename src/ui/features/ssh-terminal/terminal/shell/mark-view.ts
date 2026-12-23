import type { CommandMark, MarkEvent } from "./command-marks";

/** The mark pointed at, or with its menu open. */
export interface MarkView {
  mark: CommandMark;
  at: { x: number; y: number };
  menu: boolean;
}

/** What shows after the pointer did something at a mark. */
export function nextMarkView(
  current: MarkView | null,
  event: MarkEvent,
  mark: CommandMark,
  element: HTMLElement,
): MarkView | null {
  if (event !== "click" && current?.menu) return current;
  if (event === "leave") return null;
  const box = element.getBoundingClientRect();
  return {
    mark,
    at: { x: box.right, y: box.top + box.height / 2 },
    menu: event === "click",
  };
}
