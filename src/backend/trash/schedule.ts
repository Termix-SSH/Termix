/** Empties what has been in the trash long enough. */

import { logAudit } from "../audit/audit-logger.js";
import { coreTimers } from "../schedule/timers.js";
import { expireTrash } from "./trash.js";

const EVERY_MS = 60 * 60_000;

export async function runTrashExpiry(now = Date.now()): Promise<number> {
  const expired = await expireTrash(now);
  const byUser = new Map<string, number>();
  for (const item of expired) {
    byUser.set(item.userId, (byUser.get(item.userId) ?? 0) + 1);
  }
  for (const [userId, items] of byUser) {
    await logAudit({
      userId: null,
      username: "system",
      action: "trash_expired",
      resourceType: "trash",
      resourceId: userId,
      details: JSON.stringify({ items }),
      success: true,
    });
  }
  return expired.length;
}

export function startTrashExpiry(): void {
  coreTimers.every(EVERY_MS, () => runTrashExpiry(), {
    id: "trash_expiry",
    firstAfterMs: 5 * 60_000,
  });
}
