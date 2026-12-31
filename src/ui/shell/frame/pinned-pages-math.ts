/** Shortest and tallest the pinned area may be dragged, in px. */
const PINNED_MIN = 30;

/**
 * The height that shows every row. A max height counts the box's border and
 * scrollHeight doesn't. The spare pixel covers rounding when zoomed.
 */
export function pinnedContentHeight(box: {
  scrollHeight: number;
  offsetHeight: number;
  clientHeight: number;
}): number {
  return box.scrollHeight + box.offsetHeight - box.clientHeight + 1;
}

/**
 * The tallest the pinned area may get before it scrolls: what the user
 * dragged it to, never more than its rows need, never under one row.
 */
export function clampPinnedHeight(
  wanted: number,
  content: number,
  room: number,
): number {
  const most = Math.max(PINNED_MIN, Math.min(content, room));
  return Math.round(Math.min(most, Math.max(PINNED_MIN, wanted)));
}

/** Pins in a new order: `id` moved to where `target` is. */
export function movePin(pinned: string[], id: string, target: string) {
  if (!pinned.includes(id) || !pinned.includes(target) || id === target)
    return pinned;
  const next = pinned.filter((other) => other !== id);
  next.splice(next.indexOf(target), 0, id);
  return next;
}

/** One place up or down, for the menu. */
export function stepPin(pinned: string[], id: string, by: 1 | -1) {
  const at = pinned.indexOf(id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= pinned.length) return pinned;
  const next = [...pinned];
  [next[at], next[to]] = [next[to], next[at]];
  return next;
}
