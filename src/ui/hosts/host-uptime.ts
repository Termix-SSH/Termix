import { useEffect, useState, useSyncExternalStore } from "react";
import { createListeners } from "@/lib/listeners";

/** Percent online over 30 days by host id, from the status feature. */
type Source = (ids: number[]) => Promise<Record<string, number | null>>;

let source: Source | null = null;
const listeners = createListeners();

export function registerHostUptime(next: Source) {
  source = next;
  listeners.emit();
  return () => {
    if (source !== next) return;
    source = null;
    listeners.emit();
  };
}

export function useHasHostUptime() {
  return useSyncExternalStore(listeners.subscribe, () => source !== null);
}

/** The percents of the rows on screen. `key` is their ids, comma separated. */
export function useHostUptime(key: string) {
  const read = useSyncExternalStore(listeners.subscribe, () => source);
  const [percents, setPercents] = useState<Record<string, number | null>>({});
  useEffect(() => {
    if (!read || !key) return;
    let cancelled = false;
    read(key.split(",").map(Number))
      .then((result) => {
        if (!cancelled) setPercents((old) => ({ ...old, ...result }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [read, key]);
  return percents;
}
