import type { PluginHostRecord } from "@/app-api";
import type { TunnelConnection } from "../../../types/tunnels/types";
import type { useClientTunnels } from "./use-client-tunnels";
import type { useSavedTunnels } from "./saved-tunnels";
import type { TunnelDraft } from "./tunnel-draft";
import type { TunnelRow } from "./tunnel-model";

/** Saves and deletes tunnels, on a host or on this computer. */
export function tunnelStorage(
  saved: ReturnType<typeof useSavedTunnels>,
  client: ReturnType<typeof useClientTunnels>,
) {
  const listOf = (id: number | null) => saved.byHost.get(Number(id)) ?? [];
  const without = (row: TunnelRow) =>
    listOf(row.hostId).filter((_, i) => i !== row.index);

  const save = async (
    row: TunnelRow | null,
    draft: TunnelDraft,
    tunnel: TunnelConnection,
    host: PluginHostRecord,
  ) => {
    if (draft.place === "client") {
      const next = [...client.tunnels];
      if (row) next[row.index] = tunnel as (typeof next)[number];
      else next.push(tunnel as (typeof next)[number]);
      await client.save(next);
      return;
    }
    const target = Number(host.id);
    if (row && row.hostId !== target) {
      // Added first, so a refused save does not lose the tunnel.
      await saved.save(target, [...listOf(target), tunnel]);
      await saved.save(Number(row.hostId), without(row));
    } else if (row) {
      await saved.save(
        target,
        listOf(target).map((item, i) => (i === row.index ? tunnel : item)),
      );
    } else {
      await saved.save(target, [...listOf(target), tunnel]);
    }
  };

  const remove = async (row: TunnelRow) => {
    if (row.place === "client") {
      await client.save(client.tunnels.filter((_, i) => i !== row.index));
    } else {
      await saved.save(Number(row.hostId), without(row));
    }
  };

  return { save, remove };
}
