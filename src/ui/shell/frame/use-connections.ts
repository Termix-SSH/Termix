import { useEffect, useRef, useState } from "react";
import type { Tab, TabType } from "@/types/ui-types";
import { getActiveSessions, type OpenTabRecord } from "@/api/open-tabs-api";
import type { TabHandle } from "@/app-api";
import { useTabHandlesVersion } from "../tab-handles";
import { getTabType } from "../tab-registry";
import { useShellController } from "../controller/ShellControllerProvider";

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

/**
 * Sessions from before a reload that still run on the server but have no
 * tab, checked every 15 s while there are any.
 */
export function useLiveBackground(
  records: OpenTabRecord[],
  open: Tab[],
): { record: OpenTabRecord; sessionId: string }[] {
  const openIds = new Set(open.map((tab) => tab.instanceId).filter(Boolean));
  const waiting = records.filter((record) => !openIds.has(record.id));
  const key = waiting.map((record) => record.id).join(",");
  const [live, setLive] = useState<Map<string, string>>(() => new Map());
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const check = async () => {
      if (document.hidden) return;
      const sessions = await getActiveSessions().catch(() => []);
      if (!alive) return;
      setLive(
        new Map(
          sessions
            .filter((session) => session.tabInstanceId)
            .map((session) => [
              String(session.tabInstanceId),
              session.sessionId,
            ]),
        ),
      );
    };
    void check();
    const timer = window.setInterval(check, 15000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [key]);
  return waiting.flatMap((record) => {
    const sessionId = live.get(record.id);
    return sessionId ? [{ record, sessionId }] : [];
  });
}

/** Opens a session left running in the background, in a tab again. */
export function useReopenBackground() {
  const { tabs, hosts } = useShellController();
  return (record: OpenTabRecord, restoredSessionId?: string | null) => {
    const host = record.hostId
      ? hosts.list.find((h) => h.id === String(record.hostId))
      : undefined;
    if (!host && !getTabType(record.tabType)?.hostless) return;
    tabs.setBackground((prev) => prev.filter((r) => r.id !== record.id));
    if (host) {
      tabs.open(host, record.tabType as TabType, {
        instanceId: record.id,
        restoredSessionId: restoredSessionId ?? record.backendSessionId ?? null,
        savedLabel: record.label,
      });
    } else {
      tabs.openSingleton(record.tabType as TabType);
    }
  };
}
