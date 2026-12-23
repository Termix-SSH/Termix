import { and, desc, eq, gte, inArray, lt, sql, type SQL } from "drizzle-orm";
import type { FeatureDatabase, FeatureTable } from "../types.js";
import type { CommandHistoryRow } from "./tables.js";

type Table = FeatureTable<CommandHistoryRow>;

export type HistoryRepository = ReturnType<typeof createHistoryRepository>;

/** What to look for in someone's history. Empty means all of it. */
export interface HistoryFilter {
  text?: string;
  hostId?: number;
  /** ISO times: from `since` up to, not including, `until`. */
  since?: string;
  until?: string;
}

export interface HistoryEntry {
  id: number;
  hostId: number;
  command: string;
  executedAt: string;
}

// Rows read at once, and the most one page reads before it is sent short.
const CHUNK = 500;
const MOST_ROWS_PER_PAGE = 5_000;

/** Command history storage. Writes are followed by persist(), reads are not. */
export function createHistoryRepository(db: FeatureDatabase, table: Table) {
  // Text with a % or _ in it is looked for as typed. "!" escapes the same way
  // on every database, a backslash does not.
  const matching = (userId: string, filter: HistoryFilter): SQL | undefined => {
    const text = filter.text?.toLowerCase().replace(/[!%_]/g, "!$&");
    return and(
      eq(table.userId, userId),
      filter.hostId === undefined ? undefined : eq(table.hostId, filter.hostId),
      text
        ? sql`lower(${table.command}) like ${`%${text}%`} escape '!'`
        : undefined,
      filter.since ? gte(table.executedAt, filter.since) : undefined,
      filter.until ? lt(table.executedAt, filter.until) : undefined,
    );
  };

  /** The rows older than `before`, newest first. */
  const chunk = (
    userId: string,
    filter: HistoryFilter,
    before: number | undefined,
    limit: number,
  ): Promise<HistoryEntry[]> =>
    db
      .client()
      .select({
        id: table.id,
        hostId: table.hostId,
        command: table.command,
        executedAt: table.executedAt,
      })
      .from(table)
      .where(
        and(
          matching(userId, filter),
          before === undefined ? undefined : lt(table.id, before),
        ),
      )
      .orderBy(desc(table.id))
      .limit(limit);

  return {
    /**
     * One page across hosts, newest first. A command run many times on a host
     * is listed once per page. `next` is where the page after it starts.
     */
    async search(
      userId: string,
      filter: HistoryFilter,
      before: number | undefined,
      limit: number,
    ): Promise<{ entries: HistoryEntry[]; next: number | null }> {
      const entries: HistoryEntry[] = [];
      const seen = new Set<string>();
      let cursor = before;
      for (let read = 0; read < MOST_ROWS_PER_PAGE; read += CHUNK) {
        const rows = await chunk(userId, filter, cursor, CHUNK);
        for (const row of rows) {
          const key = `${row.hostId} ${row.command}`;
          if (!seen.has(key)) {
            if (entries.length === limit) return { entries, next: cursor! };
            seen.add(key);
            entries.push(row);
          }
          cursor = row.id;
        }
        if (rows.length < CHUNK) return { entries, next: null };
      }
      return { entries, next: cursor ?? null };
    },

    async count(userId: string, filter: HistoryFilter): Promise<number> {
      const [row] = await db
        .client()
        .select({ total: sql<number>`count(*)` })
        .from(table)
        .where(matching(userId, filter));
      return Number(row?.total ?? 0);
    },

    async deleteMatching(userId: string, filter: HistoryFilter): Promise<void> {
      await db.client().delete(table).where(matching(userId, filter));
      await db.persist();
    },

    /** The ids of the entries `test` picks, read a bit at a time. */
    async findIds(
      userId: string,
      test: (command: string) => boolean,
    ): Promise<number[]> {
      const ids: number[] = [];
      let cursor: number | undefined;
      for (;;) {
        const rows = await chunk(userId, {}, cursor, CHUNK);
        for (const row of rows) if (test(row.command)) ids.push(row.id);
        if (rows.length < CHUNK) return ids;
        cursor = rows[rows.length - 1].id;
        // A long history must not hold up everyone else.
        await new Promise((resolve) => setImmediate(resolve));
      }
    },

    async deleteIds(userId: string, ids: number[]): Promise<void> {
      for (let i = 0; i < ids.length; i += CHUNK) {
        await db
          .client()
          .delete(table)
          .where(
            and(
              eq(table.userId, userId),
              inArray(table.id, ids.slice(i, i + CHUNK)),
            ),
          );
      }
      await db.persist();
    },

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
