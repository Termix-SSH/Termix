import { useSyncExternalStore } from "react";
import { wait } from "@/lib/wait";
import { createListeners } from "@/lib/listeners";
import type { UserEventsClient } from "@/lib/user-events";
import type { MutedHost } from "../../../types/alerts/types.js";

/** What the mute dialog was opened for. Empty asks in the dialog. */
export interface MuteTarget {
  hostId?: number;
  folder?: string;
}

interface Deps {
  events: UserEventsClient;
  loadMuted: () => Promise<MutedHost[]>;
  pollMs?: number;
}

/**
 * Which hosts are muted now, for the mark on each host, and the request that
 * opens the mute dialog from a menu.
 */
export function createMaintenanceStore(deps: Deps) {
  const pollMs = deps.pollMs ?? 60_000;
  let muted = new Map<number, MutedHost>();
  let version = 0;
  let request: MuteTarget | null = null;
  const listeners = createListeners();
  let controller: AbortController | null = null;
  let off: (() => void) | null = null;

  const reload = async () => {
    try {
      const list = await deps.loadMuted();
      muted = new Map(list.map((entry) => [entry.hostId, entry]));
      listeners.emit();
    } catch {
      // Offline; the next round tries again.
    }
  };

  /** A window was added or ended. */
  const changed = () => {
    version++;
    listeners.emit();
    void reload();
  };

  return {
    start(): void {
      if (controller) return;
      controller = new AbortController();
      const { signal } = controller;
      off = deps.events.on("maintenance", changed);
      void (async () => {
        while (!signal.aborted) {
          await reload();
          await wait(pollMs, signal);
        }
      })();
    },

    stop(): void {
      controller?.abort();
      controller = null;
      off?.();
      off = null;
    },

    subscribe: listeners.subscribe,
    changed,

    muted: (hostId: number) => muted.get(hostId) ?? null,
    version: () => version,

    request: () => request,
    open(target: MuteTarget): void {
      request = target;
      listeners.emit();
    },
    close(): void {
      request = null;
      listeners.emit();
    },
  };
}

export type MaintenanceStore = ReturnType<typeof createMaintenanceStore>;

export function useMutedHost(
  store: MaintenanceStore,
  hostId: number,
): MutedHost | null {
  return useSyncExternalStore(store.subscribe, () => store.muted(hostId));
}

export function useMuteRequest(store: MaintenanceStore): MuteTarget | null {
  return useSyncExternalStore(store.subscribe, store.request);
}

export function useMaintenanceVersion(store: MaintenanceStore): number {
  return useSyncExternalStore(store.subscribe, store.version);
}
