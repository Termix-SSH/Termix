/** Tables a start may take rows from: sign-ins that ran out and settings. */
const MAY_SHRINK = new Set(["sessions", "settings"]);

/** What the upgrade lost, as short lines. New tables and rows are fine. */
export function compareCounts(before, after) {
  return Object.entries(before)
    .filter(
      ([table, count]) =>
        count > 0 && !MAY_SHRINK.has(table) && !(after[table] >= count),
    )
    .map(
      ([table, count]) =>
        `${table} had ${count} rows and has ${after[table] ?? "no table"}`,
    );
}
