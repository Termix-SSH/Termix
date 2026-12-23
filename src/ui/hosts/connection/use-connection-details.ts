import { useEffect, useState } from "react";
import type { TabHandle } from "@/app-api";
import { getConnectionDetails } from "@/api/connection-details-api";
import type { ConnectionDetails } from "@/types/connection-details";

export type HandleWithDetails = TabHandle & {
  connectionDetails?: () => Promise<ConnectionDetails | null>;
};

/**
 * Details from the given terminal tabs, which also reach a linked server, and
 * with a host id the other open connections this server holds to it.
 */
export function useConnectionDetails(
  handles: Array<TabHandle | null | undefined>,
  hostId?: number,
): { connections: ConnectionDetails[]; loading: boolean } {
  const [state, setState] = useState<{
    connections: ConnectionDetails[];
    loading: boolean;
  }>({ connections: [], loading: true });

  useEffect(() => {
    let live = true;
    void (async () => {
      const found = await Promise.all([
        ...handles.map((handle) =>
          Promise.resolve(
            (handle as HandleWithDetails | null)?.connectionDetails?.(),
          ).catch(() => null),
        ),
        hostId ? getConnectionDetails(hostId).catch(() => []) : [],
      ]);
      if (!live) return;
      const unique = new Map<string, ConnectionDetails>();
      for (const item of found.flat()) {
        if (item?.id) unique.set(item.id, item);
      }
      setState({ connections: [...unique.values()], loading: false });
    })();
    return () => {
      live = false;
    };
    // The handles are new objects on every draw; their count is what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handles.length, hostId]);

  return state;
}
