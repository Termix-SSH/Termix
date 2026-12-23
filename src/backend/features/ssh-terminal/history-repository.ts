import { and, desc, eq, sql } from "drizzle-orm";
import type { FeatureDatabase, FeatureTable } from "../types.js";
import type { CommandHistoryRow } from "./tables.js";

type Table = FeatureTable<CommandHistoryRow>;

export type HistoryRepository = ReturnType<typeof createHistoryRepository>;

/** Command history storage. Writes are followed by persist(), reads are not. */
export function createHistoryRepository(db: FeatureDatabase, table: Table) {
  return {
    async create(
      userId: string,
      hostId: number,
      command: string,
      executedAt = new Date().toISOString(),
    ): Promise<void> {
      await db
        .client()
        .insert(table)
        .values({ userId, hostId, command, executedAt });
      await db.persist();
    },

    async listUniqueCommandsForHost(
      userId: string,
      hostId: number,
      limit = 500,
    ): Promise<string[]> {
      const rows = await db
        .client()
        .select({
          command: table.command,
          maxExecutedAt: sql<number>`MAX(${table.executedAt})`,
        })
        .from(table)
        .where(and(eq(table.userId, userId), eq(table.hostId, hostId)))
        .groupBy(table.command)
        .orderBy(desc(sql`MAX(${table.executedAt})`))
        .limit(limit);
      return rows.map((row) => row.command);
    },

    async listCommandsForHost(
      userId: string,
      hostId: number,
      limit = 200,
    ): Promise<Array<{ command: string; executedAt: string }>> {
      const rows = await db
        .client()
        .select({ command: table.command, executedAt: table.executedAt })
        .from(table)
        .where(and(eq(table.userId, userId), eq(table.hostId, hostId)))
        .orderBy(desc(table.executedAt))
        .limit(limit);
      return rows;
    },

    async deleteCommandForHost(
      userId: string,
      hostId: number,
      command: string,
    ): Promise<void> {
      await db
        .client()
        .delete(table)
        .where(
          and(
            eq(table.userId, userId),
            eq(table.hostId, hostId),
            eq(table.command, command),
          ),
        );
      await db.persist();
    },

    async deleteByUserAndHost(userId: string, hostId: number): Promise<void> {
      await db
        .client()
        .delete(table)
        .where(and(eq(table.userId, userId), eq(table.hostId, hostId)));
      await db.persist();
    },
  };
}
