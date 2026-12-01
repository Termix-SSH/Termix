/**
 * A frame keeps the keyboard when its tab is hidden, since the shell never
 * sees the keys typed into it. After a tab switch that would send them to a
 * terminal the person can't see, on another server. So when the active tab
 * changes, a hidden frame that holds focus loses it, and the one tab frame
 * on screen gets it when nothing else has focus.
 */

import { onSharedStateChange } from "./frame-state";

function isShown(element: Element): boolean {
  if (!element.isConnected) return false;
  if (typeof element.checkVisibility === "function") {
    return element.checkVisibility({ visibilityProperty: true });
  }
  return element.getClientRects().length > 0;
}

export function settleFrameFocus(doc: Document = document): void {
  const active = doc.activeElement;
  const idle = !active || active === doc.body;
  const hiddenFrame =
    active instanceof HTMLIFrameElement &&
    active.hasAttribute("data-plugin-frame") &&
    !isShown(active);
  if (!idle && !hiddenFrame) return;
  if (hiddenFrame) active.blur();
  const tabs = Array.from(
    doc.querySelectorAll<HTMLIFrameElement>("iframe[data-frame-tab]"),
  ).filter(isShown);
  // With split panes it can't know which one the person meant.
  if (tabs.length === 1) tabs[0].focus();
}

export function watchFrameFocus(): () => void {
  let frame = 0;
  const stop = onSharedStateChange((changed) => {
    if (!("activeTabId" in changed) && !("splits" in changed)) return;
    cancelAnimationFrame(frame);
    // After the layout drew the new tab.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => settleFrameFocus());
    });
  });
  return () => {
    stop();
    cancelAnimationFrame(frame);
  };
}
