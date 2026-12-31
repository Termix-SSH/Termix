// A server keeps sync ids unique across users, so one can never name another
// user's host. A desktop keeps each linked account as its own local user, and
// a host or login shared between two of them arrives under the same sync id.
// Tables not named here go through sync/account-ids.ts.
const PER_USER_ON_DESKTOP = new Set([
  "ssh_data",
  "ssh_credentials",
  "ssh_folders",
]);

/** Whether two accounts on a desktop can have the same sync id in a table. */
export const isPerUser = (table: string): boolean =>
  PER_USER_ON_DESKTOP.has(table);

/** The statements that set up the sync id index for one table. */
export function syncIdIndexStatements(
  table: string,
  embedded: boolean,
): string[] {
  if (embedded && isPerUser(table)) {
    return [
      `DROP INDEX IF EXISTS idx_${table}_sync_id`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_${table}_user_sync_id ON ${table}(user_id, sync_id)`,
    ];
  }
  return [
    `DROP INDEX IF EXISTS idx_${table}_user_sync_id`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_${table}_sync_id ON ${table}(sync_id)`,
  ];
}
