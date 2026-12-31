import type { MouseEvent } from "react";
import { middleClickClose } from "@/components/close-row";
import type { HostRowFrame } from "@/shell/frame/host-row-frame";

/**
 * Middle click on a host row. An open row that can be closed closes; any other
 * opens one more tab, like a link in a browser.
 */
export function hostMiddleClick({
  hostId,
  frame,
  selectionMode,
  isTouchOnly,
  openNew,
}: {
  hostId: string;
  frame: HostRowFrame | null;
  selectionMode: boolean;
  isTouchOnly: boolean;
  openNew: () => void;
}) {
  if (selectionMode) return {};
  if (frame?.showClose && frame.openCount(hostId) > 0)
    return middleClickClose(() => frame.close(hostId));
  if (isTouchOnly) return {};
  // A dialog the row opened is in a portal; its clicks are not the row's.
  const middle = (event: MouseEvent<HTMLElement>) => {
    if (
      event.button !== 1 ||
      !event.currentTarget.contains(event.target as Node)
    )
      return false;
    event.preventDefault();
    return true;
  };
  return {
    onMouseDown: (event: MouseEvent<HTMLElement>) => {
      if (middle(event)) openNew();
    },
    // Linux pastes the selection into the focused terminal on release.
    onMouseUp: (event: MouseEvent<HTMLElement>) => void middle(event),
  };
}
