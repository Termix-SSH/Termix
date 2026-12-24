import { createContext, useSyncExternalStore, useContext } from "react";

export const StatusTabContext = createContext<string | undefined>(undefined);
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

export const outlets = new Map<string, HTMLElement>();
export function subscribe(update: () => void) {
  subscribers.add(update);
  return () => {
    subscribers.delete(update);
  };
}

export const subscribers = new Set<() => void>();
