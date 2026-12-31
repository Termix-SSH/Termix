import type { FocusEvent, MouseEvent } from "react";
import { kit } from "@/components/kit-looks";
import { getPreferredHostAction } from "@/lib/local-adaptive-preferences";
import { preloadTabSurface } from "@/shell/tabUtils";
import type { TabType } from "@/types/ui-types";

/** What a screen reader and the tree's keyboard handling read off a row. */
export function rowTreeProps({
  hostId,
  depth,
  tabIndex,
  setSize,
  posInSet,
  expandable,
  expanded,
  selectionMode,
  selected,
  current,
  label,
}: {
  hostId: string;
  depth: number;
  tabIndex?: number;
  setSize?: number;
  posInSet?: number;
  expandable: boolean;
  expanded: boolean;
  selectionMode: boolean;
  selected: boolean;
  current: boolean;
  label: string;
}) {
  return {
    "data-host-id": hostId,
    role: "treeitem",
    tabIndex,
    "aria-level": depth + 1,
    "aria-setsize": setSize,
    "aria-posinset": posInSet,
    "aria-expanded": expandable ? expanded : undefined,
    "aria-selected": selectionMode ? selected : undefined,
    "aria-label": label,
    "aria-current": current || undefined,
  };
}

/** Which of the row's background and ring classes apply. */
export function rowClassName({
  striped,
  inFront,
  searched,
  selected,
  menuOpen,
  canDrag,
  nestTarget,
  dragging,
}: {
  striped: boolean;
  inFront: boolean;
  searched: boolean;
  selected: boolean;
  menuOpen: boolean;
  canDrag: boolean;
  nestTarget: boolean;
  dragging: boolean;
}): string {
  const fill = selected
    ? kit.selected
    : striped && !menuOpen && !inFront
      ? kit.groupFill
      : "";
  return [
    "group relative flex items-stretch select-none",
    inFront ? kit.hoverSelected : kit.hover,
    canDrag ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
    fill,
    searched || (inFront && !selected)
      ? `text-selected-fg ${kit.selected}`
      : "",
    menuOpen && !inFront ? kit.hoverFill : "",
    nestTarget ? `${kit.selected} ${kit.ringFocus}` : "",
    dragging ? "opacity-40" : "",
  ].join(" ");
}

/** Loads what a click is likely to open, and tells the tree about hover. */
export function rowPointerProps({
  hostId,
  action,
  actions,
  onHoverChange,
}: {
  hostId: string;
  action: TabType;
  actions: TabType[];
  onHoverChange?: (hovered: boolean) => void;
}) {
  return {
    onPointerEnter: () => {
      if (action) preloadTabSurface(action);
      const preferred = getPreferredHostAction(hostId, actions, action);
      if (preferred !== action) preloadTabSurface(preferred);
    },
    onMouseEnter: () => onHoverChange?.(true),
    onMouseLeave: () => onHoverChange?.(false),
    // The keyboard gets the same tray as the pointer.
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (
        event.target === event.currentTarget &&
        event.currentTarget.matches(":focus-visible")
      )
        onHoverChange?.(true);
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget))
        onHoverChange?.(false);
    },
  };
}

export function rowContextMenu(
  blocked: boolean,
  openAt: (position: { x: number; y: number }) => void,
) {
  return (event: MouseEvent) => {
    if (blocked) return;
    event.preventDefault();
    event.stopPropagation();
    openAt({ x: event.clientX, y: event.clientY });
  };
}
