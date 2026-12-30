import { wait } from "@/lib/wait";
import { createListeners } from "@/lib/listeners";
import { useSyncExternalStore } from "react";
import type { AlertItem } from "../../../types/alerts/types.js";
import type { UserEventsClient } from "@/api/user-events";

export type ReadIds = number[] | "all";

interface AlertsStoreDeps {
  /** Core's one event stream; the alerts topic rides on it. */
  events: UserEventsClient;
  /** The unread count, for when the stream is down. */
  loadUnread: () => Promise<number>;
  pollMs?: number;
}

/**
 * The live side of the inbox: the unread count every badge shows, and every
 * new alert as it arrives, from the stream shared by the whole app.
 */
export function createAlertsStore(deps: AlertsStoreDeps) {
  const pollMs = deps.pollMs ?? 60_000;
  let unread = 0;
  let version = 0;
  const seen = new Set<number>();
  const listeners = createListeners();
  const itemListeners = createListeners<[item: AlertItem, isNew: boolean]>();
  const readListeners = createListeners<[ids: ReadIds, read: boolean]>();
  const removedListeners = createListeners<[ids: number[]]>();
  let controller: AbortController | null = null;
  let offs: Array<() => void> = [];

  const emit = () => {
    listeners.emit();
  };

  const setUnread = (count: number) => {
    if (count === unread) return;
    unread = Math.max(0, count);
    emit();
  };

  const onItem = (item: AlertItem) => {
    const isNew = !seen.has(item.id);
    // A muted one was never shown, so it is still new when its window ends.
    if (!item.muted) seen.add(item.id);
    version++;
    emit();
    itemListeners.emit(item, isNew);
  };

  const markedRead = (ids: ReadIds, read: boolean) => {
    readListeners.emit(ids, read);
    // An unread only list has to load the ones that are unread again.
    if (read) return;
    version++;
    emit();
  };

  const poll = async () => {
    try {
      setUnread(await deps.loadUnread());
    } catch {
      // Offline; the stream retries by itself.
    }
  };

  return {
    start(): void {
      if (controller) return;
      controller = new AbortController();
      const { signal } = controller;
      const { events } = deps;
      offs = [
        events.on("unread", (data) =>
          setUnread(Number((data as { count?: unknown }).count)),
        ),
        events.on("item", (data) => onItem(data as AlertItem)),
        // Read or deleted in another tab, on another device or from a link.
        events.on("read", (data) => {
          const { ids, read } = data as { ids: ReadIds; read: boolean };
          readListeners.emit(ids, read);
        }),
        events.on("removed", (data) =>
          removedListeners.emit((data as { ids: number[] }).ids),
        ),
        events.onStatus((up) => {
          if (!up) void poll();
        }),
        events.want("alerts"),
      ];
      // A proxy that buffers the stream would hold the count back forever.
      void (async () => {
        while (!signal.aborted) {
          await wait(pollMs, signal);
          if (signal.aborted) return;
          await poll();
        }
      })();
    },

    stop(): void {
      controller?.abort();
      controller = null;
      for (const off of offs) off();
      offs = [];
    },

    subscribe: listeners.subscribe,

    /** Every alert that arrives while the app is open, and whether it is new. */
    onItem: itemListeners.subscribe,

    /** Tells every open list, so the bell and the page agree at once. */
    markedRead,
    onRead: readListeners.subscribe,
    onRemoved: removedListeners.subscribe,

    unread: () => unread,
    /** Bumps whenever an alert arrives, so open lists know to reload. */
    version: () => version,
    setUnread,
  };
}

export type AlertsStore = ReturnType<typeof createAlertsStore>;

export function useUnreadCount(store: AlertsStore): number {
  return useSyncExternalStore(store.subscribe, store.unread, store.unread);
}

export function useAlertsVersion(store: AlertsStore): number {
  return useSyncExternalStore(store.subscribe, store.version, store.version);
}
