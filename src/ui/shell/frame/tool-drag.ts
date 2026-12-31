import { useRef, type PointerEvent } from "react";
import type { Tab } from "@/types/ui-types";
import { findPaneByTab } from "../split/split-tree";
import {
  beginSplitDrag,
  endSplitDrag,
  moveSplitDrag,
  type SplitDragSource,
} from "../split/split-drag";

export function useToolDrag(tabs: Tab[]) {
  const press = useRef<{
    id: number;
    x: number;
    y: number;
    started: boolean;
  } | null>(null);
  const skipClick = useRef(false);
  return (tab?: Tab) => {
    if (!tab) return {};
    return {
      onPointerDown(event: PointerEvent<HTMLElement>) {
        skipClick.current = false;
        if (event.button !== 0 || event.pointerType === "touch") return;
        press.current = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          started: false,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove(event: PointerEvent<HTMLElement>) {
        const down = press.current;
        if (!down || down.id !== event.pointerId) return;
        if (down.started) return moveSplitDrag(event.clientX, event.clientY);
        if (Math.hypot(event.clientX - down.x, event.clientY - down.y) < 6)
          return;
        const label = tab.customLabel ?? tab.label;
        let source: SplitDragSource = { kind: "tab", tabId: tab.id, label };
        if (tab.parentSplitTabId) {
          const parent = tabs.find((item) => item.id === tab.parentSplitTabId);
          const pane = parent?.split && findPaneByTab(parent.split, tab.id);
          if (!pane || !parent) return;
          source = {
            kind: "pane",
            splitTabId: parent.id,
            paneId: pane.id,
            label,
          };
        }
        down.started = true;
        skipClick.current = true;
        beginSplitDrag(source, event.clientX, event.clientY);
      },
      onPointerUp() {
        if (press.current?.started) endSplitDrag(true);
        press.current = null;
      },
      onLostPointerCapture() {
        if (press.current?.started) endSplitDrag(false);
        press.current = null;
      },
      onClickCapture(event: React.MouseEvent) {
        if (skipClick.current) event.stopPropagation();
        skipClick.current = false;
      },
    };
  };
}
