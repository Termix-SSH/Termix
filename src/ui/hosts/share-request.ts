import { useSyncExternalStore } from "react";
import type { Host } from "@/types/ui-types";

/** What to share: one host, or a folder by its path. */
export type ShareRequest = { host: Host } | { folder: string };

let current: ShareRequest | null = null;
const listeners = new Set<() => void>();

function publish(next: ShareRequest | null) {
  current = next;
  for (const listener of listeners) listener();
}

/**
 * Asks the Hosts page to show the share view. The sidebar has no room for
 * it, so the caller also brings up the Hosts tab.
 */
export function requestShare(request: ShareRequest): void {
  publish(request);
}

export function clearShareRequest(): void {
  publish(null);
}

export function useShareRequest(): ShareRequest | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}
