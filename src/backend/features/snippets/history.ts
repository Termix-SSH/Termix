/**
 * What a snippet read before each change, so it can be compared and put back.
 * Only the content and description are kept. A secret is only ever its
 * {{NAME}} there.
 */

import { and, desc, eq, inArray } from "drizzle-orm";
import { users } from "../../database/db/schema.js";
import type { SnippetVersion } from "../../../types/snippets/schedules.js";
import type { FeatureContext, FeatureTable } from "../types.js";

export const MAX_VERSIONS = 50;

export interface SnippetVersionRow {
  id: number;
  userId: string;
  snippetId: number;
  content: string;
  description: string | null;
  changedBy: string;
  createdAt: string;
}

interface Versioned {
  content?: unknown;
  description?: unknown;
}

const clean = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

export function createSnippetHistory(
  ctx: Pick<FeatureContext, "db" | "log">,
  table: FeatureTable<SnippetVersionRow>,
) {
  async function rows(snippetId: number) {
    return ctx.db
      .client()
      .select()
      .from(table)
      .where(eq(table.snippetId, snippetId))
      .orderBy(desc(table.id));
  }

  return {
    /**
     * Keeps `before` when `after` changes its content or description. Fields
     * `after` leaves out did not change. Never stops the save.
     */
    async record(
      before: Versioned & { id?: unknown; userId?: unknown },
      after: Versioned,
      changedBy: string,
    ): Promise<void> {
      const changed = (["content", "description"] as const).some(
        (field) =>
          after[field] !== undefined &&
          clean(after[field]) !== clean(before[field]),
      );
      const snippetId = Number(before.id);
      if (!changed || !Number.isInteger(snippetId)) return;
      try {
        await ctx.db
          .client()
          .insert(table)
          .values({
            userId: String(before.userId),
            snippetId,
            content: String(before.content ?? ""),
            description: clean(before.description) || null,
            changedBy,
            createdAt: new Date().toISOString(),
          });
        const old = (await rows(snippetId)).slice(MAX_VERSIONS);
        if (old.length > 0) {
          await ctx.db
            .client()
            .delete(table)
            .where(
              inArray(
                table.id,
                old.map((row) => row.id),
              ),
            );
        }
        await ctx.db.persist();
      } catch (error) {
        ctx.log.warn(
          `Could not keep a snippet version: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },

    /** Newest first. The caller has checked who may see the snippet. */
    async list(snippetId: number): Promise<SnippetVersion[]> {
      const found = await rows(snippetId);
      if (found.length === 0) return [];
      const names = await ctx.db
        .client()
        .select({ id: users.id, username: users.username })
        .from(users)
        .where(
          inArray(users.id, [...new Set(found.map((row) => row.changedBy))]),
        );
      const byId = new Map(names.map((user) => [user.id, user.username]));
      return found.map((row) => ({
        id: row.id,
        content: row.content,
        description: row.description,
        changedBy: byId.get(row.changedBy) ?? "",
        changedAt: row.createdAt,
      }));
    },

    async find(
      snippetId: number,
      versionId: number,
    ): Promise<SnippetVersionRow | null> {
      const [row] = await ctx.db
        .client()
        .select()
        .from(table)
        .where(and(eq(table.id, versionId), eq(table.snippetId, snippetId)))
        .limit(1);
      return row ?? null;
    },

    async removeFor(snippetId: number): Promise<void> {
      await ctx.db.client().delete(table).where(eq(table.snippetId, snippetId));
      await ctx.db.persist();
    },

    async removeAll(userId: string): Promise<void> {
      await ctx.db.client().delete(table).where(eq(table.userId, userId));
      await ctx.db.persist();
    },
  };
}

export type SnippetHistory = ReturnType<typeof createSnippetHistory>;
