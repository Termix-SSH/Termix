import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { smartFolders } from "../db/schema.js";
import type { DatabaseContext } from "./database-context.js";
import { rowsAffected } from "./mutation-result.js";
import { insertReturning, updateReturning } from "./returning.js";

type SmartFolderRecord = typeof smartFolders.$inferSelect;

export class SmartFolderRepository {
  constructor(
    private readonly context: DatabaseContext,
    private readonly onWrite?: () => void | Promise<void>,
  ) {}

  async listByUserId(userId: string): Promise<SmartFolderRecord[]> {
    return this.context.drizzle
      .select()
      .from(smartFolders)
      .where(eq(smartFolders.userId, userId))
      .orderBy(smartFolders.name, smartFolders.id);
  }

  async create(
    userId: string,
    values: { name: string; rules: string },
  ): Promise<SmartFolderRecord> {
    const rows = await insertReturning(this.context, smartFolders, {
      userId,
      syncId: randomUUID(),
      ...values,
    });
    await this.onWrite?.();
    return rows[0];
  }

  /** Null when the user has no folder with that id. */
  async update(
    userId: string,
    id: number,
    values: { name: string; rules: string },
  ): Promise<SmartFolderRecord | null> {
    const rows = await updateReturning(
      this.context,
      smartFolders,
      { ...values, updatedAt: new Date().toISOString() },
      and(eq(smartFolders.id, id), eq(smartFolders.userId, userId)),
    );
    if (rows.length === 0) return null;
    await this.onWrite?.();
    return rows[0];
  }

  async delete(userId: string, id: number): Promise<boolean> {
    const result = await this.context.drizzle
      .delete(smartFolders)
      .where(and(eq(smartFolders.id, id), eq(smartFolders.userId, userId)));
    const deleted = rowsAffected(result) > 0;
    if (deleted) await this.onWrite?.();
    return deleted;
  }

  async deleteByUserId(userId: string): Promise<void> {
    await this.context.drizzle
      .delete(smartFolders)
      .where(eq(smartFolders.userId, userId));
    await this.onWrite?.();
  }
}
