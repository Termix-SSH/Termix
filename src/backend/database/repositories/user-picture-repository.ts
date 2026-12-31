import { and, eq } from "drizzle-orm";
import { userPictures } from "../db/schema.js";
import type { DatabaseContext } from "./database-context.js";
import { rowsAffected } from "./mutation-result.js";

export type UserPictureRecord = typeof userPictures.$inferSelect;

export class UserPictureRepository {
  constructor(private readonly context: DatabaseContext) {}

  async findByUserId(userId: string): Promise<UserPictureRecord | null> {
    const rows = await this.context.drizzle
      .select()
      .from(userPictures)
      .where(eq(userPictures.userId, userId))
      .limit(1);
    return rows[0] ?? null;
  }

  /** Who has a picture, without the pictures themselves. */
  async list(): Promise<
    Array<{ userId: string; etag: string; shown: boolean }>
  > {
    return this.context.drizzle
      .select({
        userId: userPictures.userId,
        etag: userPictures.etag,
        shown: userPictures.shown,
      })
      .from(userPictures);
  }

  /** Stores the picture, keeping the user's choice about showing it. */
  async save(
    userId: string,
    picture: { provider: string; data: string; etag: string },
  ): Promise<void> {
    const values = { ...picture, updatedAt: new Date().toISOString() };
    const update = () =>
      this.context.drizzle
        .update(userPictures)
        .set(values)
        .where(eq(userPictures.userId, userId));
    if (rowsAffected(await update()) > 0) return;
    try {
      await this.context.drizzle
        .insert(userPictures)
        .values({ userId, ...values });
    } catch (error) {
      // Another sign in of the same user put the row there first.
      if (rowsAffected(await update()) === 0) throw error;
    }
  }

  async setShown(userId: string, shown: boolean): Promise<boolean> {
    const result = await this.context.drizzle
      .update(userPictures)
      .set({ shown })
      .where(eq(userPictures.userId, userId));
    return rowsAffected(result) > 0;
  }

  /** Removes the picture, or only one that this sign in gave. */
  async delete(userId: string, provider?: string): Promise<boolean> {
    const result = await this.context.drizzle
      .delete(userPictures)
      .where(
        and(
          eq(userPictures.userId, userId),
          provider === undefined
            ? undefined
            : eq(userPictures.provider, provider),
        ),
      );
    return rowsAffected(result) > 0;
  }
}
