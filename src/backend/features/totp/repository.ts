import { eq } from "drizzle-orm";
import type { FeatureContext } from "../types.js";

export interface EnrollmentRecord {
  userId: string;
  secret: string | null;
  pendingSecret: string | null;
  backupCodes: string | null;
  createdAt: string;
  updatedAt: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Table = any;
type Drizzle = any;
/* eslint-enable @typescript-eslint/no-explicit-any */

export type EnrollmentRepository = ReturnType<
  typeof createEnrollmentRepository
>;

/** Sealed values only: nothing here ever sees a plaintext secret. */
export function createEnrollmentRepository(
  db: FeatureContext["db"],
  table: Table,
) {
  const client = () => db.client<Drizzle>();

  async function find(userId: string): Promise<EnrollmentRecord | null> {
    const rows = await client()
      .select()
      .from(table)
      .where(eq(table.userId, userId))
      .limit(1);
    return (rows[0] as EnrollmentRecord) ?? null;
  }

  async function save(
    userId: string,
    values: Partial<
      Pick<EnrollmentRecord, "secret" | "pendingSecret" | "backupCodes">
    >,
  ): Promise<void> {
    const now = new Date().toISOString();
    if (await find(userId)) {
      await client()
        .update(table)
        .set({ ...values, updatedAt: now })
        .where(eq(table.userId, userId));
    } else {
      await client()
        .insert(table)
        .values({ userId, ...values, createdAt: now, updatedAt: now });
    }
    await db.persist();
  }

  return {
    find,
    save,

    async remove(userId: string): Promise<void> {
      await client().delete(table).where(eq(table.userId, userId));
      await db.persist();
    },
  };
}
