import type { SortKey } from "@/sidebar/host-sort";
import type { GridCard } from "./dashboard-layout";

export const HOST_SORTS: Partial<Record<SortKey, string>> = {
  default: "hosts.sortDefault",
  "name-asc": "hosts.sortNameAsc",
  "name-desc": "hosts.sortNameDesc",
  "ip-asc": "hosts.sortIpAsc",
  "ip-desc": "hosts.sortIpDesc",
  "status-online": "hosts.sortOnlineFirst",
  "status-offline": "hosts.sortOfflineFirst",
};

const SORT_KEY = "dashboardTab.hostStatusSort";

export function hostShowFor(card: GridCard): "pinned" | "all" {
  return card.config?.show === "pinned" ? "pinned" : "all";
}

export function hostSortFor(card: GridCard): SortKey {
  try {
    const sort = card.config?.sort ?? localStorage.getItem(SORT_KEY);
    if (typeof sort === "string" && Object.hasOwn(HOST_SORTS, sort))
      return sort as SortKey;
  } catch {
    // Storage may be unavailable.
  }
  return "default";
}
