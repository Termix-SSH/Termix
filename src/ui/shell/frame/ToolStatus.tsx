import { useContext } from "react";
import { createPortal } from "react-dom";
import {
  StatusTabContext,
  useToolStatusOutlet,
} from "@/shell/frame/tool-status-outlet";

/** Keeps tool status inside its feature context while drawing it in the frame. */
export function ToolStatus({
  tabId,
  children,
  fallback,
}: {
  tabId?: string;
  children: React.ReactNode;
  fallback?: React.ReactNode;
}) {
  const contextId = useContext(StatusTabContext);
  const outlet = useToolStatusOutlet(tabId);
  return outlet
    ? createPortal(children, outlet)
    : !(tabId ?? contextId)
      ? fallback
      : null;
}
