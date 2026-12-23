import { and, desc, eq, inArray, isNull, lt } from "drizzle-orm";
import { trashItems } from "../db/schema.js";
import type { DatabaseContext } from "./database-context.js";
import { rowsAffected } from "./mutation-result.js";
import { insertReturning } from "./returning.js";

export type TrashKind = "host" | "credential" | "folder";
export type TrashRecord = typeof trashItems.$inferSelect;
export type TrashSummary = Omit<TrashRecord, "payload">;
type NewTrashRecord = typeof trashItems.$inferInsert;

/** Everything but the payload, which can be large and holds secrets. */
const SUMMARY = {
  id: trashItems.id,
  userId: trashItems.userId,
  kind: trashItems.kind,
  state: trashItems.state,
  parentId: trashItems.parentId,
  recordId: trashItems.recordId,
  syncId: trashItems.syncId,
  name: trashItems.name,
  detail: trashItems.detail,
  folder: trashItems.folder,
  deletedBy: trashItems.deletedBy,
  deletedAt: trashItems.deletedAt,
};

export class TrashRepository {
  constructor(
    private readonly context: DatabaseContext,
    private readonly onWrite?: () => void | Promise<void>,
  ) {}

  /** No save here: the delete that follows saves both. */
  async add(values: NewTrashRecord): Promise<number> {
    const [row] = await insertReturning(this.context, trashItems, values);
    return row.id;
  }

  async list(userId: string): Promise<TrashSummary[]> {
    return this.context.drizzle
      .select(SUMMARY)
      .from(trashItems)
      .where(and(eq(trashItems.userId, userId), eq(trashItems.state, "kept")))
      .orderBy(desc(trashItems.deletedAt), desc(trashItems.id));
  }

  async listPurges(userId: string): Promise<TrashSummary[]> {
    return this.context.drizzle
      .select(SUMMARY)
      .from(trashItems)
      .where(and(eq(trashItems.userId, userId), eq(trashItems.state, "purge")));
  }

  async forgetPurge(
    userId: string,
    kind: TrashKind,
    syncId: string,
  ): Promise<void> {
    await this.context.drizzle
      .delete(trashItems)
      .where(
        and(
          eq(trashItems.userId, userId),
          eq(trashItems.kind, kind),
          eq(trashItems.syncId, syncId),
          eq(trashItems.state, "purge"),
        ),
      );
  }

  async dropPurgesBefore(cutoff: string): Promise<void> {
    await this.context.drizzle
      .delete(trashItems)
      .where(
        and(eq(trashItems.state, "purge"), lt(trashItems.deletedAt, cutoff)),
      );
  }

  /** Items deleted before the cutoff that no folder holds. */
  async listExpired(cutoff: string): Promise<TrashSummary[]> {
    return this.context.drizzle
      .select(SUMMARY)
      .from(trashItems)
      .where(
        and(
          eq(trashItems.state, "kept"),
          isNull(trashItems.parentId),
          lt(trashItems.deletedAt, cutoff),
        ),
      );
  }

  async find(userId: string, id: number): Promise<TrashRecord | null> {
    const [row] = await this.context.drizzle
      .select()
      .from(trashItems)
      .where(
        and(
          eq(trashItems.id, id),
          eq(trashItems.userId, userId),
          eq(trashItems.state, "kept"),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async findBySyncId(
    userId: string,
    kind: TrashKind,
    syncId: string,
  ): Promise<TrashRecord | null> {
    const [row] = await this.context.drizzle
      .select()
      .from(trashItems)
      .where(
        and(
          eq(trashItems.userId, userId),
          eq(trashItems.kind, kind),
          eq(trashItems.syncId, syncId),
          eq(trashItems.state, "kept"),
        ),
      )
      .orderBy(desc(trashItems.id))
      .limit(1);
    return row ?? null;
  }

  async listChildren(parentId: number): Promise<TrashRecord[]> {
    return this.context.drizzle
      .select()
      .from(trashItems)
      .where(eq(trashItems.parentId, parentId))
      .orderBy(trashItems.id);
  }

  async setParent(ids: number[], parentId: number | null): Promise<void> {
    if (ids.length === 0) return;
    await this.context.drizzle
      .update(trashItems)
      .set({ parentId })
      .where(inArray(trashItems.id, ids));
    await this.onWrite?.();
  }

  async setPayload(id: number, payload: string): Promise<void> {
    await this.context.drizzle
      .update(trashItems)
      .set({ payload })
      .where(eq(trashItems.id, id));
    await this.onWrite?.();
  }

  /** Removes items, and with a folder what was deleted with it. */
  async remove(ids: number[]): Promise<number> {
    if (ids.length === 0) return 0;
    await this.context.drizzle
      .delete(trashItems)
      .where(inArray(trashItems.parentId, ids));
    const result = await this.context.drizzle
      .delete(trashItems)
      .where(inArray(trashItems.id, ids));
    await this.onWrite?.();
    return rowsAffected(result);
  }

  async deleteByUserId(userId: string): Promise<void> {
    await this.context.drizzle
      .delete(trashItems)
      .where(eq(trashItems.userId, userId));
    await this.onWrite?.();
  }
}
