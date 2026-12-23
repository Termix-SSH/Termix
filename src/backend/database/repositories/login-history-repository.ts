import { and, desc, eq, lte } from "drizzle-orm";
import { loginHistory } from "../db/schema.js";
import type { DatabaseContext } from "./database-context.js";

export type LoginHistoryRecord = typeof loginHistory.$inferSelect;
type NewLoginHistoryRecord = typeof loginHistory.$inferInsert;

/**
 * Entries kept per user, good and failed counted apart, so somebody guessing
 * a password cannot push the real sign ins out of the list.
 */
export const LOGIN_HISTORY_KEEP = 50;

export class LoginHistoryRepository {
  constructor(
    private readonly context: DatabaseContext,
    private readonly onWrite?: () => void | Promise<void>,
  ) {}

  async add(entry: NewLoginHistoryRecord): Promise<void> {
    await this.context.drizzle.insert(loginHistory).values(entry);
    const sameKind = and(
      eq(loginHistory.userId, entry.userId),
      eq(loginHistory.success, entry.success),
    );
    const [tooOld] = await this.context.drizzle
      .select({ id: loginHistory.id })
      .from(loginHistory)
      .where(sameKind)
      .orderBy(desc(loginHistory.id))
      .limit(1)
      .offset(LOGIN_HISTORY_KEEP);
    if (tooOld) {
      await this.context.drizzle
        .delete(loginHistory)
        .where(and(sameKind, lte(loginHistory.id, tooOld.id)));
    }
    await this.onWrite?.();
  }

  /** Newest first. */
  async listByUserId(userId: string): Promise<LoginHistoryRecord[]> {
    return this.context.drizzle
      .select()
      .from(loginHistory)
      .where(eq(loginHistory.userId, userId))
      .orderBy(desc(loginHistory.id));
  }

  async deleteByUserId(userId: string): Promise<void> {
    await this.context.drizzle
      .delete(loginHistory)
      .where(eq(loginHistory.userId, userId));
    await this.onWrite?.();
  }
}
