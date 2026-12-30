import { useMemo, useState } from "react";
import type { Host } from "@/types/ui-types";
import type { UpdateStatus } from "../../../types/host-metrics/metrics";
import { filterHosts } from "../host-columns";

export type Attention = "updates" | "restart" | null;

/** The rows after the search and the "only these" choice. */
export function useAttention(hosts: Host[], query: string) {
  const [attention, setAttention] = useState<Attention>(null);
  const [updates, setUpdates] = useState(new Map<number, UpdateStatus>());
  const rows = useMemo(() => {
    const found = filterHosts(hosts, query);
    if (!attention) return found;
    return found.filter((host) => {
      const status = updates.get(Number(host.id));
      return attention === "updates" ? !!status?.pending : status?.rebootNeeded;
    });
  }, [hosts, query, attention, updates]);
  return { rows, attention, setAttention, setUpdates };
}
