import { useSyncExternalStore } from "react";
import type { AlertItem } from "../../../types/alerts/types.js";
import type { UserEventsClient } from "@/lib/user-events";

export { parseServerSentEvents } from "@/lib/user-events";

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
  const listeners = new Set<() => void>();
  const itemListeners = new Set<(item: AlertItem, isNew: boolean) => void>();
  let controller: AbortController | null = null;
  let offs: Array<() => void> = [];

  const emit = () => {
    for (const listener of listeners) listener();
  };

  const setUnread = (count: number) => {
    if (count === unread) return;
    unread = Math.max(0, count);
    emit();
  };

  const onItem = (item: AlertItem) => {
    const isNew = !seen.has(item.id);
    seen.add(item.id);
    version++;
    emit();
    for (const listener of itemListeners) listener(item, isNew);
  };

  const wait = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });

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

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** Every alert that arrives while the app is open, and whether it is new. */
    onItem(listener: (item: AlertItem, isNew: boolean) => void): () => void {
      itemListeners.add(listener);
      return () => {
        itemListeners.delete(listener);
      };
    },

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
