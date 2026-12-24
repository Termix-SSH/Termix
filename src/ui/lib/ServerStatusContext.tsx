/* eslint-disable react-refresh/only-export-components */
import { hostsChanged } from "@/lib/change-events";
import React, {
  createContext,
  useEffect,
  useCallback,
  useRef,
  useMemo,
  useState,
} from "react";
import { getAllServerStatuses, hostStatusChecksOff } from "@/main-axios";
import { invalidateServerStatusCache } from "./hosts-request-cache";
import {
  ServerStatusStore,
  type ServerStatusEntry,
  type StatusValue,
} from "./server-status-store";
import { runAdaptivePolling } from "./adaptive-polling";

interface ServerStatusContextType {
  statuses: Map<number, ServerStatusEntry>;
  initialLoadComplete: boolean;
  /** No host status plugin runs, so no host is ever checked. */
  statusChecksOff: boolean;
  refreshStatuses: () => Promise<void>;
  /** "unknown" until the host has been checked. */
  getStatus: (hostId: number) => StatusValue;
}

/** Stable for the provider lifetime. Fine-grained hooks only need this. */
export const StatusStoreContext = createContext<ServerStatusStore | null>(null);
export const ServerStatusContext =
  createContext<ServerStatusContextType | null>(null);

/** The mounted provider's store, for code outside React (plugin host lists). */
export let activeStore: ServerStatusStore | null = null;

/** The backend keeps statuses in memory, so reading them often is cheap. */
const POLL_INTERVAL = 15_000;

export function ServerStatusProvider({
  children,
  isAuthenticated = false,
}: {
  children: React.ReactNode;
  isAuthenticated?: boolean;
}) {
  const storeRef = useRef<ServerStatusStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = new ServerStatusStore();
  }
  const store = storeRef.current;

  // Bumps only full-context consumers (dashboard, folder counts, etc.).
  const [version, setVersion] = useState(0);
  const mountedRef = useRef(true);
  const refreshInFlightRef = useRef<Promise<void> | null>(null);

  useEffect(() => store.subscribeAll(() => setVersion((v) => v + 1)), [store]);

  useEffect(() => {
    activeStore = store;
    return () => {
      if (activeStore === store) activeStore = null;
    };
  }, [store]);

  const refreshStatuses = useCallback(async () => {
    if (!mountedRef.current || !isAuthenticated) return;
    if (refreshInFlightRef.current) return refreshInFlightRef.current;

    const run = (async () => {
      try {
        const data = await getAllServerStatuses();
        if (!mountedRef.current || !data || typeof data !== "object") return;
        const next = new Map<number, ServerStatusEntry>();
        const now = new Date().toISOString();
        for (const [idStr, entry] of Object.entries(data)) {
          const id = parseInt(idStr, 10);
          if (isNaN(id)) continue;
          next.set(id, {
            status: entry?.status === "online" ? "online" : "offline",
            ...(entry?.reason === "host_key_changed" && {
              reason: entry.reason,
            }),
            lastChecked: entry?.lastChecked || now,
          });
        }
        store.applyStatuses(next);
        store.setChecksOff(hostStatusChecksOff());
      } catch {
        // Keep the last known statuses rather than flipping every host.
      } finally {
        if (mountedRef.current) store.setInitialLoadComplete(true);
      }
    })();

    refreshInFlightRef.current = run.finally(() => {
      refreshInFlightRef.current = null;
    });
    return refreshInFlightRef.current;
  }, [isAuthenticated, store]);

  const getStatus = useCallback(
    (hostId: number): StatusValue => store.getStatus(hostId),
    [store],
  );

  useEffect(() => {
    mountedRef.current = true;
    if (!isAuthenticated) {
      store.clear();
      return () => {
        mountedRef.current = false;
      };
    }

    const stopPolling = runAdaptivePolling(refreshStatuses, {
      minIntervalMs: POLL_INTERVAL,
      maxIntervalMs: POLL_INTERVAL,
    });
    const onFocus = () => void refreshStatuses();
    window.addEventListener("focus", onFocus);

    return () => {
      mountedRef.current = false;
      stopPolling();
      window.removeEventListener("focus", onFocus);
    };
  }, [isAuthenticated, refreshStatuses, store]);

  useEffect(() => {
    return hostsChanged.subscribe(() => {
      invalidateServerStatusCache();
      void refreshStatuses();
    });
  }, [refreshStatuses]);

  const contextValue = useMemo(
    () => ({
      statuses: store.getStatuses(),
      initialLoadComplete: store.getInitialLoadComplete(),
      statusChecksOff: store.getChecksOff(),
      refreshStatuses,
      getStatus,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version refreshes the snapshots
    [version, refreshStatuses, getStatus],
  );

  return (
    <StatusStoreContext.Provider value={store}>
      <ServerStatusContext.Provider value={contextValue}>
        {children}
      </ServerStatusContext.Provider>
    </StatusStoreContext.Provider>
  );
}
