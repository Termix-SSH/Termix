import { createListeners } from "@/lib/listeners";
import { useCallback, useSyncExternalStore } from "react";
import type { ServerMetrics } from "../../types/host-metrics/metrics";

interface HostStats {
  /** `needs`: what the watcher shows besides the basic numbers. */
  watch: (
    hostId: number,
    listener: () => void,
    needs?: readonly string[],
  ) => () => void;
  get: (hostId: number) => ServerMetrics | null;
}

let source: HostStats | null = null;
const listeners = createListeners();
export function registerHostStats(store: HostStats) {
  source = store;
  listeners.emit();
  return () => {
    if (source !== store) return;
    source = null;
    listeners.emit();
  };
}

export function cachedHostStats(id: number) {
  return source?.get(id) ?? null;
}

/** Keeps a host's stats coming until the returned function is called once. */
export function watchHostStats(
  id: number,
  listener: () => void,
  needs?: readonly string[],
) {
  let stop = source?.watch(id, listener, needs);
  return () => {
    stop?.();
    stop = undefined;
  };
}

/** `needs` has to be the same array on every render. */
export function useHostStats(id: number | null, needs?: readonly string[]) {
  const store = useSyncExternalStore(listeners.subscribe, () => source);
  const watch = useCallback(
    (notify: () => void) =>
      store && id ? store.watch(id, notify, needs) : () => {},
    [store, id, needs],
  );
  return useSyncExternalStore(watch, () =>
    id ? (store?.get(id) ?? null) : null,
  );
}
