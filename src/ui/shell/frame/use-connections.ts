import { useEffect, useRef, useState } from "react";
import type { Tab } from "@/types/ui-types";
import type { TabHandle } from "@/app-api";
import { useTabHandlesVersion } from "../tab-handles";

export function useConnections(
  tabs: Tab[],
  handleFor: (id: string) => TabHandle | null | undefined,
  enabled: boolean,
) {
  const version = useTabHandlesVersion();
  const lookup = useRef(handleFor);
  lookup.current = handleFor;
  const [states, setStates] = useState<
    Record<string, { connected: boolean; since?: number }>
  >({});
  useEffect(() => {
    let live = true;
    const pending = new Set<string>();
    setStates({});
    if (!enabled) return;
    const probe = async (tab: Tab) => {
      if (!tab.host || pending.has(tab.id)) return;
      const handle = lookup.current(tab.id);
      if (!handle?.isConnected) return;
      pending.add(tab.id);
      try {
        const connected = await handle.isConnected();
        if (!live || typeof connected !== "boolean") return;
        const since =
          connected &&
          tab.type === "terminal" &&
          typeof handle.connectedSince === "function"
            ? await handle.connectedSince()
            : undefined;
        if (!live || lookup.current(tab.id) !== handle) return;
        const time =
          typeof since === "number" && Number.isFinite(since)
            ? since
            : undefined;
        setStates((prev) =>
          prev[tab.id]?.connected === connected && prev[tab.id]?.since === time
            ? prev
            : { ...prev, [tab.id]: { connected, since: time } },
        );
      } catch {
        if (live)
          setStates((prev) => {
            if (!(tab.id in prev)) return prev;
            const next = { ...prev };
            delete next[tab.id];
            return next;
          });
      } finally {
        pending.delete(tab.id);
      }
    };
    const refresh = () => {
      if (!document.hidden) tabs.forEach((tab) => void probe(tab));
    };
    refresh();
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [tabs, version, enabled]);
  return states;
}

/** Above this the delay shows yellow. */
export const SLOW_DELAY_MS = 250;

/** The front tab's round trip to its host, checked every 5 s while shown. */
export function useDelay(
  handle: TabHandle | null | undefined,
  connected: boolean | undefined,
): number | undefined {
  const [delay, setDelay] = useState<number>();
  useEffect(() => {
    setDelay(undefined);
    const measure = handle?.delay;
    if (!connected || typeof measure !== "function") return;
    let live = true;
    let busy = false;
    const check = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const ms = await (measure as () => Promise<unknown>)();
        if (live) setDelay(typeof ms === "number" ? ms : undefined);
      } catch {
        if (live) setDelay(undefined);
      } finally {
        busy = false;
      }
    };
    void check();
    const timer = window.setInterval(check, 5000);
    document.addEventListener("visibilitychange", check);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [handle, connected]);
  return delay;
}
