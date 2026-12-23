import { createListeners } from "@/lib/listeners";
import { useCallback, useEffect, useState } from "react";
import type { TunnelConnection } from "../../../types/tunnels/types";
import { getSavedTunnels, saveHostTunnels } from "./api";

interface SavedTunnelsState {
  /** Saved tunnels by host id. Hosts without any are missing. */
  byHost: Map<number, TunnelConnection[]>;
  loaded: boolean;
  reload: () => Promise<void>;
  /** Replaces one host's list, then reloads. */
  save: (hostId: number, connections: TunnelConnection[]) => Promise<void>;
}

const listeners = createListeners();
let cache: Map<number, TunnelConnection[]> | null = null;

function publish(next: Map<number, TunnelConnection[]>): void {
  cache = next;
  listeners.emit();
}

async function refresh(): Promise<void> {
  const saved = await getSavedTunnels();
  publish(new Map(saved.map((entry) => [entry.hostId, entry.connections])));
}

/** The saved server tunnels of every host the user can reach. */
export function useSavedTunnels(): SavedTunnelsState {
  const [, setVersion] = useState(0);

  useEffect(() => {
    void refresh().catch(() => {});
    return listeners.subscribe(() => setVersion((version) => version + 1));
  }, []);

  const save = useCallback(
    async (hostId: number, connections: TunnelConnection[]) => {
      await saveHostTunnels(hostId, connections);
      await refresh();
    },
    [],
  );

  return {
    byHost: cache ?? new Map(),
    loaded: cache !== null,
    reload: refresh,
    save,
  };
}

/** Forgets the cached lists, for tests. */
export function resetSavedTunnels(): void {
  cache = null;
  listeners.clear();
}
