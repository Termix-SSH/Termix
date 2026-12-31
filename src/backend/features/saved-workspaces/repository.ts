import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { SortPosition } from "../../http/reorder.js";
import { wireId } from "../../sync/account-ids.js";
import {
  parseWorkspacePayload,
  type SavedWorkspacePayload,
  type SavedWorkspaceSummary,
} from "../../../types/saved-workspaces/payload.js";
import type { FeatureDatabase, FeatureTable } from "../types.js";

export interface WorkspaceRow {
  id: number;
  userId: string;
  name: string;
  payload: string;
  sortOrder: number;
  syncId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type WorkspaceRepository = ReturnType<typeof createWorkspaceRepository>;

// The dashboard is always there, so it is not counted.
const countTabs = (payload: string) =>
  parseWorkspacePayload(payload)?.tabs.filter((tab) => tab.type !== "dashboard")
    .length ?? 0;

const summary = (row: WorkspaceRow): SavedWorkspaceSummary => ({
  id: row.id,
  syncId: row.syncId && wireId(row.userId, row.syncId),
  name: row.name,
  tabCount: countTabs(row.payload),
  updatedAt: row.updatedAt,
});

/** Every query names the owner. Nobody reaches another person's rows. */
export function createWorkspaceRepository(
  db: FeatureDatabase,
  table: FeatureTable<WorkspaceRow>,
) {
  const owned = (userId: string, id: number) =>
    and(eq(table.userId, userId), eq(table.id, id));
  const now = () => new Date().toISOString();

  function rows(userId: string): Promise<WorkspaceRow[]> {
    return db
      .client()
      .select()
      .from(table)
      .where(eq(table.userId, userId))
      .orderBy(asc(table.sortOrder), asc(table.id)) as Promise<WorkspaceRow[]>;
  }

  async function find(
    userId: string,
    id: number,
  ): Promise<WorkspaceRow | null> {
    const found = await db
      .client()
      .select()
      .from(table)
      .where(owned(userId, id))
      .limit(1);
    return (found[0] as WorkspaceRow | undefined) ?? null;
  }

  return {
    async list(userId: string): Promise<SavedWorkspaceSummary[]> {
      return (await rows(userId)).map(summary);
    },

    async get(userId: string, id: number) {
      const row = await find(userId, id);
      if (!row) return null;
      const payload = parseWorkspacePayload(row.payload);
      return { ...summary(row), payload };
    },

    /** Null when the user has `max` already. */
    async create(
      userId: string,
      input: { name: string; payload: SavedWorkspacePayload },
      max: number,
    ): Promise<SavedWorkspaceSummary | null> {
      const existing = await rows(userId);
      if (existing.length >= max) return null;
      const syncId = randomUUID();
      const at = now();
      await db
        .client()
        .insert(table)
        .values({
          userId,
          syncId,
          name: input.name,
          payload: JSON.stringify(input.payload),
          sortOrder: (existing.at(-1)?.sortOrder ?? -1) + 1,
          createdAt: at,
          updatedAt: at,
        });
      const created = await db
        .client()
        .select()
        .from(table)
        .where(and(eq(table.userId, userId), eq(table.syncId, syncId)))
        .limit(1);
      return summary(created[0] as WorkspaceRow);
    },

    async update(
      userId: string,
      id: number,
      input: { name?: string; payload?: SavedWorkspacePayload },
    ): Promise<SavedWorkspaceSummary | null> {
      if (!(await find(userId, id))) return null;
      await db
        .client()
        .update(table)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.payload ? { payload: JSON.stringify(input.payload) } : {}),
          updatedAt: now(),
        })
        .where(owned(userId, id));
      const row = await find(userId, id);
      return row && summary(row);
    },

    async remove(userId: string, id: number): Promise<boolean> {
      if (!(await find(userId, id))) return false;
      await db.client().delete(table).where(owned(userId, id));
      return true;
    },

    /** Rows that already sit there are left alone, so they don't sync again. */
    async reorder(userId: string, positions: SortPosition[]): Promise<number> {
      const current = new Map(
        (await rows(userId)).map((row) => [row.id, row.sortOrder]),
      );
      let updated = 0;
      for (const { id, sortOrder } of positions) {
        const place = Math.trunc(sortOrder);
        if (!current.has(id) || current.get(id) === place) continue;
        await db
          .client()
          .update(table)
          .set({ sortOrder: place, updatedAt: now() })
          .where(owned(userId, id));
        updated++;
      }
      return updated;
    },

    async removeAll(userId: string): Promise<void> {
      await db.client().delete(table).where(eq(table.userId, userId));
    },
  };
}
