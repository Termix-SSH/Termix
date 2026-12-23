import type { KnownHostRow } from "@/types/known-hosts";

export const MAX_FILE_BYTES = 1024 * 1024;

/** "all", "changed", or one key type. */
export type KnownHostsFilter = string;

export function addressOf(row: { address: string; port: number }): string {
  const host = row.address.includes(":") ? `[${row.address}]` : row.address;
  return `${host}:${row.port}`;
}

export function shortDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
}

/** Changed with no date sorts above never changed. */
export function changedSortValue(row: KnownHostRow): string | null {
  return row.changedAt ?? (row.changedCount > 0 ? "0" : null);
}

export function filterKnownHosts(
  rows: KnownHostRow[],
  query: string,
  filter: KnownHostsFilter,
): KnownHostRow[] {
  const needle = query.trim().toLocaleLowerCase();
  return rows.filter((row) => {
    if (filter === "changed") {
      if (!row.changedAt && !row.changedCount) return false;
    } else if (filter !== "all" && row.keyType !== filter) {
      return false;
    }
    if (!needle) return true;
    return [row.name, addressOf(row), row.fingerprint, row.trustedBy ?? ""]
      .join("\n")
      .toLocaleLowerCase()
      .includes(needle);
  });
}
