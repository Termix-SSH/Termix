import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { hostTemplates } from "../db/schema.js";
import type { DatabaseContext } from "./database-context.js";
import { rowsAffected } from "./mutation-result.js";
import { insertReturning, updateReturning } from "./returning.js";

type HostTemplateRecord = typeof hostTemplates.$inferSelect;

export class HostTemplateRepository {
  constructor(private readonly context: DatabaseContext) {}

  async listByUserId(userId: string): Promise<HostTemplateRecord[]> {
    return this.context.drizzle
      .select()
      .from(hostTemplates)
      .where(eq(hostTemplates.userId, userId))
      .orderBy(hostTemplates.name, hostTemplates.id);
  }

  async findForUser(
    userId: string,
    id: number,
  ): Promise<HostTemplateRecord | null> {
    const rows = await this.context.drizzle
      .select()
      .from(hostTemplates)
      .where(and(eq(hostTemplates.id, id), eq(hostTemplates.userId, userId)))
      .limit(1);
    return rows[0] ?? null;
  }

  async create(
    userId: string,
    values: { name: string; setup: string },
  ): Promise<HostTemplateRecord> {
    const rows = await insertReturning(this.context, hostTemplates, {
      userId,
      syncId: randomUUID(),
      ...values,
    });
    return rows[0];
  }

  /** Null when the user has no template with that id. */
  async rename(
    userId: string,
    id: number,
    name: string,
  ): Promise<HostTemplateRecord | null> {
    const rows = await updateReturning(
      this.context,
      hostTemplates,
      { name, updatedAt: new Date().toISOString() },
      and(eq(hostTemplates.id, id), eq(hostTemplates.userId, userId)),
    );
    return rows[0] ?? null;
  }

  async delete(userId: string, id: number): Promise<boolean> {
    const result = await this.context.drizzle
      .delete(hostTemplates)
      .where(and(eq(hostTemplates.id, id), eq(hostTemplates.userId, userId)));
    return rowsAffected(result) > 0;
  }

  async deleteByUserId(userId: string): Promise<void> {
    await this.context.drizzle
      .delete(hostTemplates)
      .where(eq(hostTemplates.userId, userId));
  }
}
