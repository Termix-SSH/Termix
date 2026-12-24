import { createContext, useContext, useSyncExternalStore } from "react";
import type {
  ServerStatusEntry,
  ServerStatusStore,
  StatusValue,
} from "@/lib/server-status-store";

/** The mounted provider's store, for code outside React (plugin host lists). */
let activeStore: ServerStatusStore | null = null;

/** Makes a store the live one until the returned call. */
export function showStatusStore(store: ServerStatusStore): () => void {
  activeStore = store;
  return () => {
    if (activeStore === store) activeStore = null;
  };
}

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

/** A host's live status outside React. "unknown" with no provider mounted. */
export function getLiveHostStatus(hostId: number): StatusValue {
  return activeStore?.getStatus(hostId) ?? "unknown";
}

export function useServerStatus() {
  const context = useContext(ServerStatusContext);
  if (!context) {
    throw new Error(
      "useServerStatus must be used within a ServerStatusProvider",
    );
  }
  return context;
}

/**
 * Subscribe to a single host's status. Only re-renders when that host's
 * status changes. Null when status checks are off for the host, or for
 * every host when nothing checks them.
 */
export function useHostStatus(
  hostId: number,
  statusCheckEnabled: boolean = true,
): StatusValue | null {
  const store = useStatusStore();
  const status = useSyncExternalStore(
    (onChange) => store.subscribeHost(hostId, onChange),
    () => (store.getChecksOff() ? null : store.getStatus(hostId)),
    () => (store.getChecksOff() ? null : store.getStatus(hostId)),
  );
  return statusCheckEnabled ? status : null;
}

/** Whether the host answered with another key than the saved one. */
export function useHostKeyChanged(hostId: number): boolean {
  const store = useStatusStore();
  const changed = () => store.hasChangedKey(hostId);
  return useSyncExternalStore(
    (onChange) => store.subscribeHost(hostId, onChange),
    changed,
    changed,
  );
}

/** Meta flags without depending on the full status map. */
export function useServerStatusMeta(): {
  initialLoadComplete: boolean;
  /** No host status plugin runs, so no host is ever checked. */
  statusChecksOff: boolean;
} {
  const store = useStatusStore();
  useSyncExternalStore(
    (onChange) => store.subscribeMeta(onChange),
    () => store.getMetaSnapshot(),
    () => store.getMetaSnapshot(),
  );
  return {
    initialLoadComplete: store.getInitialLoadComplete(),
    statusChecksOff: store.getChecksOff(),
  };
}

/**
 * One host's status for plugin views, which can render outside the app shell
 * (a standalone window). Null there, and while the host has not been checked.
 */
export function useOptionalHostStatusEntry(
  hostId: number | undefined,
): { status: "online" | "offline" } | null {
  const store = useContext(StatusStoreContext);
  const status = useSyncExternalStore(
    (onChange) =>
      store && hostId !== undefined
        ? store.subscribeHost(hostId, onChange)
        : () => {},
    () => (store && hostId !== undefined ? store.getStatus(hostId) : "unknown"),
    noStatus,
  );
  return status === "unknown" ? null : { status };
}

function useStatusStore(): ServerStatusStore {
  const store = useContext(StatusStoreContext);
  if (!store) {
    throw new Error("Server status store hooks require ServerStatusProvider");
  }
  return store;
}

const noStatus = (): StatusValue => "unknown";
