import { and, eq } from "drizzle-orm";
import { hostUsage } from "../db/schema.js";
import type { DatabaseContext } from "./database-context.js";
import { insertReturning, updateReturning } from "./returning.js";

export interface HostUsage {
  hostId: number;
  lastUsedAt: string | null;
  os: string | null;
}

export class HostUsageRepository {
  constructor(
    private readonly context: DatabaseContext,
    private readonly onWrite?: () => void | Promise<void>,
  ) {}

  async listByUserId(userId: string): Promise<HostUsage[]> {
    return this.context.drizzle
      .select({
        hostId: hostUsage.hostId,
        lastUsedAt: hostUsage.lastUsedAt,
        os: hostUsage.os,
      })
      .from(hostUsage)
      .where(eq(hostUsage.userId, userId));
  }

  /** Writes only the values given. */
  async record(
    userId: string,
    hostId: number,
    values: { lastUsedAt?: string; os?: string },
  ): Promise<void> {
    const where = and(
      eq(hostUsage.userId, userId),
      eq(hostUsage.hostId, hostId),
    );
    const updated = await updateReturning(
      this.context,
      hostUsage,
      values,
      where,
    );
    if (updated.length === 0) {
      try {
        await insertReturning(this.context, hostUsage, {
          userId,
          hostId,
          ...values,
        });
      } catch {
        // Another request added the row first.
        await updateReturning(this.context, hostUsage, values, where);
      }
    }
    await this.onWrite?.();
  }
}
