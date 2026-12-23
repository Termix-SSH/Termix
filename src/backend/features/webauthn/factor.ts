import { eq } from "drizzle-orm";
import type { FeatureAuth } from "../auth.js";
import type { FeatureContext, FeatureTable } from "../types.js";

export const SECURITY_KEY_FACTOR = "security-key";

type Table = FeatureTable<{ userId: string; enabledAt: string }>;

export type FactorState = ReturnType<typeof createFactorState>;

/** Whether a user asked for their key after the password. */
export function createFactorState(
  auth: Pick<FeatureAuth, "recordEnrollment" | "removeEnrollment">,
  db: FeatureContext["db"],
  table: Table,
) {
  const client = () => db.client();
  const remove = async (userId: string) => {
    const drizzle = await client();
    await drizzle.delete(table).where(eq(table.userId, userId));
    await db.persist();
  };

  return {
    async isOn(userId: string): Promise<boolean> {
      const drizzle = await client();
      const rows = await drizzle
        .select()
        .from(table)
        .where(eq(table.userId, userId))
        .limit(1);
      return rows.length > 0;
    },

    /** Core's policy first, so a refusal leaves nothing half on. */
    async turnOn(userId: string): Promise<void> {
      await auth.recordEnrollment(userId, SECURITY_KEY_FACTOR);
      if (await this.isOn(userId)) return;
      const drizzle = await client();
      await drizzle
        .insert(table)
        .values({ userId, enabledAt: new Date().toISOString() });
      await db.persist();
    },

    async turnOff(userId: string): Promise<void> {
      await auth.removeEnrollment(userId, SECURITY_KEY_FACTOR);
      await remove(userId);
    },

    clear: remove,
  };
}
