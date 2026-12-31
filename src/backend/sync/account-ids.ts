/**
 * A desktop keeps each linked account as a local user of its own, and most
 * tables hold a sync id only once. When two accounts have the same record (a
 * snippet shared with both, a server that was copied), the second one's is
 * stored with the account behind it. It never leaves the device that way.
 */

/** Finds sync ids in stored text. Rows from before sync have one of 32 digits. */
export const SYNC_ID =
  /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\b[0-9a-f]{32}\b/gi;

export const accountId = (userId: string, syncId: string): string =>
  `${syncId}:${userId}`;

/** The sync id everybody else knows a stored one by. */
export function wireId(userId: unknown, stored: string): string {
  const suffix = `:${String(userId)}`;
  return stored.endsWith(suffix) ? stored.slice(0, -suffix.length) : stored;
}

/** Every form a record of this account can be stored under. */
export const storedIds = (userId: string, syncIds: string[]): string[] =>
  syncIds.flatMap((syncId) => [syncId, accountId(userId, syncId)]);
