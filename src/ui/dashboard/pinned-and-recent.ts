import type { RecentActivityItem } from "@/api/dashboard-api";
import type { Host } from "@/types/ui-types";

/** Pinned hosts first, then the ones opened last, with no repeats. */
export function pinnedAndRecent(
  hosts: Host[],
  activity: RecentActivityItem[],
): Host[] {
  const pinned = hosts.filter((host) => host.pin);
  const seen = new Set(pinned.map((host) => host.id));
  const byId = new Map(hosts.map((host) => [host.id, host]));
  const recent: Host[] = [];
  for (const item of activity) {
    const host = byId.get(String(item.hostId));
    if (!host || seen.has(host.id)) continue;
    seen.add(host.id);
    recent.push(host);
    if (recent.length >= RECENT_LIMIT) break;
  }
  return [...pinned, ...recent];
}

export const RECENT_LIMIT = 8;
