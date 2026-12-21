import { cachedHostStats } from "./host-stats";
import type { Host } from "@/types/ui-types";

export const keyOf = (host: Host) => host.id;
export const nameOf = (host: Host) => host.name || host.ip;
export const address = (host: Host) =>
  [host.username, host.ip].filter(Boolean).join("@") +
  (host.port && host.port !== 22 ? ":" + host.port : "");
export const tags = (host: Host) => host.tags?.join(", ") ?? "";
export const lastSeen = (host: Host) =>
  host.lastAccess ? new Date(host.lastAccess).toLocaleString() : "-";
export function filterHosts(hosts: Host[], query: string) {
  const term = query.trim().toLowerCase();
  return term
    ? hosts.filter((h) =>
        [nameOf(h), address(h), h.folder, tags(h)].some((v) =>
          v?.toLowerCase().includes(term),
        ),
      )
    : hosts;
}

export function statSort(
  host: Host,
  field: "cpu" | "memory" | "disk" | "uptime",
) {
  const stats = cachedHostStats(Number(host.id));
  return field === "uptime" ? stats?.uptime?.seconds : stats?.[field]?.percent;
}
