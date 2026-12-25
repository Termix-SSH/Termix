import { formatDateTime } from "@/lib/format";
import { customFieldValue } from "@/types/custom-fields";
import { cachedHostStats } from "./host-stats";
import type { Host } from "@/types/ui-types";

export const keyOf = (host: Host) => host.id;
export const nameOf = (host: Host) => host.name || host.ip;
export const address = (host: Host) =>
  [host.username, host.ip].filter(Boolean).join("@") +
  (host.port && host.port !== 22 ? ":" + host.port : "");
export const tags = (host: Host) => host.tags?.join(", ") ?? "";
export const lastSeen = (host: Host) =>
  host.lastAccess ? formatDateTime(host.lastAccess) : "-";
export function filterHosts(hosts: Host[], query: string) {
  const term = query.trim().toLowerCase();
  return term
    ? hosts.filter((h) =>
        [
          nameOf(h),
          address(h),
          h.folder,
          tags(h),
          ...(h.customFields ?? []).map((field) => field.value),
        ].some((v) => v?.toLowerCase().includes(term)),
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

export const fieldValue = (host: Host, name: string) =>
  customFieldValue(host.customFields, name) ?? "";

/** Every custom field name in use, one spelling each. */
export function customFieldNames(hosts: Host[]): string[] {
  const names = new Map<string, string>();
  for (const host of hosts) {
    for (const field of host.customFields ?? []) {
      const key = field.name.toLowerCase();
      if (!names.has(key)) names.set(key, field.name);
    }
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b));
}
