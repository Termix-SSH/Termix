import { and, desc, eq, gte, isNotNull } from "drizzle-orm";
import type { AlertItem } from "../../../types/alerts/types.js";
import type { FeatureDatabase } from "../types.js";
import { toItem, type ItemRow } from "./repository-rows.js";
import { items as itemsDef } from "./tables.js";

/** The troubles behind alerts: which are still open and who heard of them. */
export function problemRepository(db: FeatureDatabase) {
  const items = db.define<ItemRow>(itemsDef);

  return {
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
  };
}
