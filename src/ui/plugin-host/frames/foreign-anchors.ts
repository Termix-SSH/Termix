/**
 * Where a frame's foreign layer sits when it is not on the page wide layer:
 * a box next to the frame's iframe, so the browser moves the frame and the
 * parts drawn over it together, with nothing to measure on scroll. Full size
 * tab views get one from the start, so their layer never has to move (moving
 * it would reload every part on it).
 */

import { createListeners } from "@/lib/listeners";

const anchors = new Map<HTMLIFrameElement, HTMLElement>();
const listeners = createListeners();

let notifyQueued = false;

// A view that remounts drops its anchor and sets a new one in the same
// commit. Telling listeners once, after both, keeps the empty moment from
// rerendering the shell and remounting the view again in a loop.
function changed(): void {
  if (notifyQueued) return;
  notifyQueued = true;
  queueMicrotask(() => {
    notifyQueued = false;
    listeners.emit();
  });
}

export function setForeignAnchor(
  iframe: HTMLIFrameElement,
  anchor: HTMLElement | null,
): void {
  if (anchor) {
    if (anchors.get(iframe) === anchor) return;
    anchors.set(iframe, anchor);
  } else {
    if (!anchors.has(iframe)) return;
    anchors.delete(iframe);
  }
  changed();
}

export function foreignAnchorOf(iframe: HTMLIFrameElement): HTMLElement | null {
  return anchors.get(iframe) ?? null;
}

/** The box the shell scrolls the frame in, when it does. */
export function shellScrollBoxOf(
  iframe: HTMLIFrameElement,
): HTMLElement | null {
  const box = anchors.get(iframe)?.parentElement ?? null;
  return box?.dataset.shellScroll !== undefined ? box : null;
}

export const subscribeForeignAnchors = listeners.subscribe;
