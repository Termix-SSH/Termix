import { useCallback, useSyncExternalStore } from "react";
import type { ServerMetrics } from "../../types/host-metrics/metrics";

interface HostStats {
  watch: (hostId: number, listener: () => void) => () => void;
  get: (hostId: number) => ServerMetrics | null;
}

let source: HostStats | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export function registerHostStats(store: HostStats) {
  source = store;
  listeners.forEach((listener) => listener());
  return () => {
    if (source !== store) return;
    source = null;
    listeners.forEach((listener) => listener());
  };
}

export function cachedHostStats(id: number) {
  return source?.get(id) ?? null;
}

export function useHostStats(id: number | null) {
  const store = useSyncExternalStore(subscribe, () => source);
  const watch = useCallback(
    (notify: () => void) => (store && id ? store.watch(id, notify) : () => {}),
    [store, id],
  );
  return useSyncExternalStore(watch, () =>
    id ? (store?.get(id) ?? null) : null,
  );
}
