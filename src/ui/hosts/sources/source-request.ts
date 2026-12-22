import { useSyncExternalStore } from "react";

/** The list, a new source of a type, or one saved source. */
export type SourcesRequest =
  | { view: "list" }
  | { view: "add"; type: string; config?: Record<string, unknown> }
  | { view: "edit"; sourceId: number };

let current: SourcesRequest | null = null;
const listeners = new Set<() => void>();

function publish(next: SourcesRequest | null) {
  current = next;
  for (const listener of listeners) listener();
}

/**
 * Asks the Hosts page to show the sources. A caller outside it also brings
 * up the Hosts tab.
 */
export function requestSources(request: SourcesRequest): void {
  publish(request);
}

export function clearSourcesRequest(): void {
  publish(null);
}

export function useSourcesRequest(): SourcesRequest | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}
