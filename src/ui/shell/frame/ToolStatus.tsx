import { createContext, useContext, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

export const StatusTabContext = createContext<string | undefined>(undefined);

const outlets = new Map<string, HTMLElement>();
const subscribers = new Set<() => void>();
function subscribe(update: () => void) {
  subscribers.add(update);
  return () => {
    subscribers.delete(update);
  };
}

export function setToolStatusOutlet(tabId: string, node: HTMLElement | null) {
  if (node) outlets.set(tabId, node);
  else outlets.delete(tabId);
  for (const notify of subscribers) notify();
}

/** Where a tab's tool status goes, if its bottom bar is on screen. */
export function useToolStatusOutlet(tabId?: string): HTMLElement | undefined {
  const contextId = useContext(StatusTabContext);
  const id = tabId ?? contextId;
  return useSyncExternalStore(subscribe, () =>
    id ? outlets.get(id) : undefined,
  );
}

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
