import { isActive, tunnelTitle, type TunnelRow } from "./tunnel-model";
import type { TunnelRows } from "./use-tunnel-rows";

export const ALL = "all";
export type StateFilter = "all" | "running" | "stopped";

export interface Filters {
  search: string;
  state: StateFilter;
  host: string;
}

export function filterRows(list: TunnelRows, filters: Filters): TunnelRow[] {
  const needle = filters.search.trim().toLowerCase();
  return list.rows.filter((row) => {
    if (filters.host !== ALL && String(row.hostId) !== filters.host) {
      return false;
    }
    const active = isActive(list.statusOf(row));
    if (filters.state === "running" && !active) return false;
    if (filters.state === "stopped" && active) return false;
    return !needle || matches(list, row, needle);
  });
}

function matches(list: TunnelRows, row: TunnelRow, needle: string) {
  const ends = list.endsOf(row);
  return [
    tunnelTitle(row.tunnel, ends),
    ends.from,
    ends.to ?? "",
    row.host?.name ?? "",
    row.tunnel.endpointHost ?? "",
  ].some((value) => value.toLowerCase().includes(needle));
}
