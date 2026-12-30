import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  sql,
} from "drizzle-orm";
import type {
  AlertItem,
  AlertLink,
  DeliveryResult,
  Severity,
} from "../../../types/alerts/types.js";
import { insertId } from "../shared/insert-id.js";
import type { FeatureDatabase } from "../types.js";
import { toItem, type ItemRow } from "./repository-rows.js";
import { items as itemsDef } from "./tables.js";

interface NewItem {
  userId: string;
  source: string;
  category: string;
  severity: Severity;
  title: string;
  body?: string | null;
  link?: AlertLink | null;
  context?: Record<string, unknown> | null;
  dedupeKey?: string | null;
  createdAt?: string;
  muted?: boolean;
  problemKey?: string | null;
  resolved?: boolean;
}

interface ItemFilter {
  unread?: boolean;
  source?: string;
  severity?: Severity;
  limit?: number;
  beforeId?: number;
}

/** The alerts each person got, their read state and their problems. */
export function itemRepository(db: FeatureDatabase) {
  const items = db.define<ItemRow>(itemsDef);

  const methods = {
    async insertItem(item: NewItem): Promise<AlertItem> {
      const createdAt = item.createdAt ?? new Date().toISOString();
      const id = await insertId(db, items, {
        userId: item.userId,
        source: item.source,
        category: item.category,
        severity: item.severity,
        title: item.title,
        body: item.body ?? null,
        link: item.link ? JSON.stringify(item.link) : null,
        context: item.context ? JSON.stringify(item.context) : null,
        dedupeKey: item.dedupeKey ?? null,
        createdAt,
        muted: !!item.muted,
        problemKey: item.problemKey ?? null,
        resolved: !!item.resolved,
      });
      return toItem({
        id,
        ...item,
        body: item.body ?? null,
        link: item.link ? JSON.stringify(item.link) : null,
        context: item.context ? JSON.stringify(item.context) : null,
        deliveries: null,
        readAt: null,
        createdAt,
        muted: !!item.muted,
      });
    },

    async setDeliveries(id: number, results: DeliveryResult[]): Promise<void> {
      const drizzle = db.client();
      await drizzle
        .update(items)
        .set({ deliveries: JSON.stringify(results) })
        .where(eq(items.id, id));
    },

    async hasUnreadWithKey(
      userId: string,
      key: string,
      // A muted one was never heard, so it only stands in for another muted one.
      includeMuted = false,
    ): Promise<boolean> {
      const drizzle = db.client();
      const rows = await drizzle
        .select({ id: items.id })
        .from(items)
        .where(
          and(
            eq(items.userId, userId),
            eq(items.dedupeKey, key),
            isNull(items.readAt),
            includeMuted ? undefined : eq(items.muted, false),
          ),
        )
        .limit(1);
      return rows.length > 0;
    },

    async hasItemWithKey(userId: string, key: string): Promise<boolean> {
      const drizzle = db.client();
      const rows = await drizzle
        .select({ id: items.id })
        .from(items)
        .where(and(eq(items.userId, userId), eq(items.dedupeKey, key)))
        .limit(1);
      return rows.length > 0;
    },

    /**
     * The trouble behind `key` came back or ended: earlier alerts about it no
     * longer stop a new one from being heard. `resolved` marks them over.
     */
    async closeProblem(
      userId: string,
      key: string,
      resolved: boolean,
    ): Promise<void> {
      const mine = and(eq(items.userId, userId), eq(items.problemKey, key));
      const drizzle = db.client();
      if (resolved) {
        await drizzle
          .update(items)
          .set({ resolved: true, dedupeKey: null })
          .where(mine);
      } else {
        await drizzle
          .update(items)
          .set({ dedupeKey: null })
          .where(and(mine, eq(items.resolved, true)));
      }
    },

    /** The open alert about a trouble that the person was told of. */
    async heardProblem(userId: string, key: string): Promise<AlertItem | null> {
      const drizzle = db.client();
      const [row] = await drizzle
        .select()
        .from(items)
        .where(
          and(
            eq(items.userId, userId),
            eq(items.problemKey, key),
            eq(items.resolved, false),
            eq(items.muted, false),
          ),
        )
        .orderBy(desc(items.id))
        .limit(1);
      return row ? toItem(row) : null;
    },

    /** Marks the problem over for whoever has an alert about it. */
    async resolveEverywhere(key: string): Promise<void> {
      const drizzle = db.client();
      await drizzle
        .update(items)
        .set({ resolved: true, dedupeKey: null })
        .where(and(eq(items.problemKey, key), eq(items.resolved, false)));
    },

    /** Unresolved problems from the last while, the latest of each. */
    async openProblems(userId: string, since: string): Promise<AlertItem[]> {
      const drizzle = db.client();
      const rows = await drizzle
        .select()
        .from(items)
        .where(
          and(
            eq(items.userId, userId),
            isNotNull(items.problemKey),
            eq(items.resolved, false),
            gte(items.createdAt, since),
          ),
        )
        .orderBy(desc(items.id))
        .limit(200);
      const seen = new Set<string>();
      return rows
        .filter((row) => {
          if (seen.has(row.problemKey!)) return false;
          seen.add(row.problemKey!);
          return true;
        })
        .map(toItem);
    },

    async isResolved(userId: string, id: number): Promise<boolean> {
      const drizzle = db.client();
      const [row] = await drizzle
        .select({ resolved: items.resolved })
        .from(items)
        .where(and(eq(items.id, id), eq(items.userId, userId)));
      return !!row?.resolved;
    },

    /** The window ended and the trouble is still there, so it counts now. */
    async unmute(userId: string, id: number): Promise<void> {
      const drizzle = db.client();
      await drizzle
        .update(items)
        .set({ muted: false })
        .where(and(eq(items.id, id), eq(items.userId, userId)));
    },

    async listItems(
      userId: string,
      filter: ItemFilter = {},
    ): Promise<AlertItem[]> {
      const conditions = [eq(items.userId, userId)];
      if (filter.unread) conditions.push(isNull(items.readAt));
      if (filter.source) conditions.push(eq(items.source, filter.source));
      if (filter.severity) conditions.push(eq(items.severity, filter.severity));
      if (filter.beforeId) conditions.push(lt(items.id, filter.beforeId));
      const drizzle = db.client();
      const rows = await drizzle
        .select()
        .from(items)
        .where(and(...conditions))
        .orderBy(desc(items.id))
        .limit(Math.min(Math.max(filter.limit ?? 50, 1), 200));
      return rows.map(toItem);
    },

    async getItem(userId: string, id: number): Promise<AlertItem | null> {
      const drizzle = db.client();
      const [row] = await drizzle
        .select()
        .from(items)
        .where(and(eq(items.id, id), eq(items.userId, userId)));
      return row ? toItem(row) : null;
    },

    async unreadCount(userId: string): Promise<number> {
      const drizzle = db.client();
      const [row] = await drizzle
        .select({ count: sql<number>`count(*)` })
        .from(items)
        .where(
          and(
            eq(items.userId, userId),
            isNull(items.readAt),
            eq(items.muted, false),
          ),
        );
      return Number(row?.count ?? 0);
    },

    async setRead(
      userId: string,
      ids: number[] | "all",
      read: boolean,
    ): Promise<void> {
      const conditions = [eq(items.userId, userId)];
      if (ids !== "all") {
        if (ids.length === 0) return;
        conditions.push(inArray(items.id, ids));
      }
      conditions.push(read ? isNull(items.readAt) : isNotNull(items.readAt));
      const drizzle = db.client();
      await drizzle
        .update(items)
        .set({ readAt: read ? new Date().toISOString() : null })
        .where(and(...conditions));
    },

    async deleteItem(userId: string, id: number): Promise<AlertItem | null> {
      const item = await methods.getItem(userId, id);
      if (!item) return null;
      const drizzle = db.client();
      await drizzle
        .delete(items)
        .where(and(eq(items.id, id), eq(items.userId, userId)));
      return item;
    },

    /** Deletes the user's read alerts, or every alert. Returns what went. */
    async clearItems(userId: string, onlyRead: boolean): Promise<AlertItem[]> {
      const conditions = [eq(items.userId, userId)];
      if (onlyRead) conditions.push(isNotNull(items.readAt));
      const drizzle = db.client();
      const rows = await drizzle
        .select()
        .from(items)
        .where(and(...conditions));
      if (rows.length === 0) return [];
      await drizzle.delete(items).where(and(...conditions));
      return rows.map(toItem);
    },

    async pruneItems(olderThan: string): Promise<void> {
      const drizzle = db.client();
      await drizzle.delete(items).where(lt(items.createdAt, olderThan));
    },

    /** Every source and category the user has alerts from, for the rule editor. */
    async listCategories(
      userId: string,
    ): Promise<Array<{ source: string; category: string }>> {
      const drizzle = db.client();
      const rows = await drizzle
        .selectDistinct({ source: items.source, category: items.category })
        .from(items)
        .where(eq(items.userId, userId));
      return rows
        .map((row) => ({ source: row.source, category: row.category }))
        .sort((a, b) => a.category.localeCompare(b.category));
    },
  };
  return methods;
}
