import type { SFTPWrapper } from "ssh2";
import type { FeatureContext } from "../types.js";
import type { SSHSession } from "./session.js";
import { listTrash } from "./trash-service.js";

export const TRASH_RETENTION_DAYS_KEY = "trashRetentionDays";
const PURGE_INTERVAL_MS = 60 * 60 * 1000;

export async function retentionDays(ctx: FeatureContext): Promise<number> {
  try {
    const value = Number(await ctx.settings.get(TRASH_RETENTION_DAYS_KEY));
    return Number.isInteger(value) && value >= 1 && value <= 3650 ? value : 7;
  } catch {
    return 7;
  }
}

const lastPurge = new WeakMap<SSHSession, number>();

/** Clears old trash without anyone waiting for it, at most hourly per session. */
export function purgeExpiredTrash(
  ctx: FeatureContext,
  session: SSHSession,
  sftp: SFTPWrapper,
): void {
  const now = Date.now();
  if (now - (lastPurge.get(session) ?? 0) < PURGE_INTERVAL_MS) return;
  lastPurge.set(session, now);
  void retentionDays(ctx)
    .then((days) => listTrash(sftp, days))
    .catch((error) =>
      ctx.log.warn(
        `Could not purge expired trash: ${(error as Error).message}`,
      ),
    );
}
