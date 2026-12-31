import {
  type AfterUpdateView,
  getAfterUpdate,
} from "@/api/plugins-after-update-api";
import { runVisibleInterval } from "@/lib/visible-interval";
import { useState, useCallback, useEffect } from "react";

/**
 * The plugins an older Termix shipped, after the update. Null until loaded,
 * and stays null for people who may not manage plugins or servers that never
 * updated from a version that shipped plugins.
 */
export function useAfterUpdate(enabled: boolean) {
  const [view, setView] = useState<AfterUpdateView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const reload = useCallback(async () => {
    try {
      setView(await getAfterUpdate());
    } catch {
      // Keeps what is shown; the next look may work again.
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, reload]);
  const waiting = !!view?.plugins.some((p) => p.status === "waiting");
  useEffect(() => {
    if (!enabled || !waiting) return;
    return runVisibleInterval(() => void reload(), POLL_MS);
  }, [enabled, waiting, reload]);
  return { view, loaded, reload };
}

const POLL_MS = 15000;
