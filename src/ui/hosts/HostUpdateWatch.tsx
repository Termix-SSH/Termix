import { useEffect, useRef } from "react";
import { createPluginApi } from "@/lib/plugin-transport";
import { getLiveHostStatus } from "@/lib/ServerStatusContext";
import { runVisibleInterval } from "@/lib/visible-interval";
import { hostHasMetrics } from "@/features/host-metrics/host-filter";
import type { UpdateStatus } from "../../types/host-metrics/metrics";
import type { Host } from "@/types/ui-types";
import { cachedHostStats, watchHostStats } from "./host-stats";

const REFRESH_MS = 10_000;
/** Hosts asked at the same time, and how long each may take to answer. */
const ASK_AT_ONCE = 5;
const ASK_MS = 90_000;
const NEEDS = ["updates"];

/**
 * Reads the update check of every host while the Hosts page filters on it.
 * Hosts nobody looked at yet are asked a few at a time.
 */
export function HostUpdateWatch({
  hosts,
  onChange,
}: {
  hosts: Host[];
  onChange: (updates: Map<number, UpdateStatus>) => void;
}) {
  const latest = useRef({ hosts, onChange });
  latest.current = { hosts, onChange };

  useEffect(() => {
    const api = createPluginApi("host-metrics");
    const asked = new Map<number, { until: number; stop: () => void }>();
    let known = new Map<number, UpdateStatus>();
    let active = true;

    const askMore = () => {
      const now = Date.now();
      let asking = 0;
      for (const [id, ask] of asked) {
        if (known.has(id) || now > ask.until) ask.stop();
        else asking++;
      }
      for (const host of latest.current.hosts) {
        if (asking >= ASK_AT_ONCE) return;
        const id = Number(host.id);
        if (known.has(id) || asked.has(id) || !hostHasMetrics(host)) continue;
        if (getLiveHostStatus(id) !== "online") continue;
        asked.set(id, {
          until: now + ASK_MS,
          stop: watchHostStats(id, () => {}, NEEDS),
        });
        asking++;
      }
    };
    const load = async () => {
      try {
        const { data } =
          await api.get<Array<UpdateStatus & { hostId: number }>>(
            "/updates/summary",
          );
        if (!active) return;
        known = new Map(data.map((row) => [row.hostId, row]));
        for (const id of asked.keys()) {
          const updates = cachedHostStats(id)?.updates;
          if (updates) known.set(id, updates);
        }
        latest.current.onChange(known);
        askMore();
      } catch {
        // Keep the last result; the next round tries again.
      }
    };
    void load();
    const stop = runVisibleInterval(() => void load(), REFRESH_MS);
    return () => {
      active = false;
      stop();
      for (const ask of asked.values()) ask.stop();
    };
  }, []);

  return null;
}
