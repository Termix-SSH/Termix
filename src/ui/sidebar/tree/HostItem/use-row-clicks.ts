import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";
import type { HostClickBehavior } from "@/types/host-sidebar-preferences";
import { DOUBLE_CLICK_WINDOW_MS } from "./host-row-format";

interface RowClickOptions {
  selectionMode: boolean;
  onToggleSelect?: () => void;
  touch: boolean;
  /** Touch opens the tray when a click could mean more than one thing. */
  wantsTray: boolean;
  toggleTray: () => void;
  openDefault: (options?: { forceNewTab?: boolean }) => void;
  openOnDoubleClick: boolean;
  hostClickBehavior: HostClickBehavior;
}

const newTab = (event: { ctrlKey: boolean; metaKey: boolean }) =>
  event.ctrlKey || event.metaKey ? { forceNewTab: true } : undefined;

// The row's menu is in a portal; React still hands its clicks to the row.
const outsideRow = (event: MouseEvent) =>
  !event.currentTarget.contains(event.target as Node);

/** Click, double click and Enter on a host row. */
export function useRowClicks({
  selectionMode,
  onToggleSelect,
  touch,
  wantsTray,
  toggleTray,
  openDefault,
  openOnDoubleClick,
  hostClickBehavior,
}: RowClickOptions) {
  const doubleClickOpensNew =
    hostClickBehavior === "focusExistingDoubleClickNew";
  // In double click mode a single click waits out the double click window,
  // so a double click doesn't also switch to (or open) a tab first.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clearTimer, []);

  const singleClick = (event: MouseEvent) => {
    clearTimer();
    if (event.detail > 1) return;
    if (newTab(event)) openDefault({ forceNewTab: true });
    else
      timer.current = setTimeout(() => {
        timer.current = null;
        openDefault();
      }, DOUBLE_CLICK_WINDOW_MS);
  };

  return {
    onClick: (event: MouseEvent) => {
      if (outsideRow(event)) return;
      if (selectionMode) return onToggleSelect?.();
      // On touch devices, open the action tray so the per-protocol buttons
      // are reachable. If the host only exposes a single action, launch it.
      if (touch) {
        event.stopPropagation();
        return wantsTray ? toggleTray() : openDefault();
      }
      if (doubleClickOpensNew) return singleClick(event);
      if (!openOnDoubleClick) openDefault(newTab(event));
    },
    onDoubleClick: (event: MouseEvent) => {
      if (selectionMode || touch || outsideRow(event)) return;
      if (doubleClickOpensNew) {
        event.stopPropagation();
        clearTimer();
        if (!newTab(event)) openDefault({ forceNewTab: true });
        return;
      }
      if (!openOnDoubleClick) return;
      event.stopPropagation();
      openDefault(newTab(event));
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.target !== event.currentTarget) return;
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      if (selectionMode) onToggleSelect?.();
      else openDefault(newTab(event));
    },
  };
}
