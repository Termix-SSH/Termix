import { and, eq, inArray, lte } from "drizzle-orm";
import { savedSchedules } from "../db/schema.js";
import type { DatabaseContext } from "./database-context.js";
import { rowsAffected } from "./mutation-result.js";

export type SavedScheduleRecord = typeof savedSchedules.$inferSelect;

export class SavedScheduleRepository {
  constructor(
    private readonly context: DatabaseContext,
    private readonly onWrite?: () => void | Promise<void>,
  ) {}

  async find(kind: string, item: string): Promise<SavedScheduleRecord | null> {
    const [row] = await this.context.drizzle
      .select()
      .from(savedSchedules)
      .where(match(kind, item))
      .limit(1);
    return row ?? null;
  }

  async save(
    kind: string,
    item: string,
    timing: string,
    nextRunAt: string,
  ): Promise<void> {
    const update = () =>
      this.context.drizzle
        .update(savedSchedules)
        .set({ timing, nextRunAt })
        .where(match(kind, item));
    if (await this.find(kind, item)) {
      await update();
    } else {
      try {
        await this.context.drizzle
          .insert(savedSchedules)
          .values({ kind, item, timing, nextRunAt });
      } catch (error) {
        // Saved twice at the same moment. Anything else fails again here.
        if (!(await this.find(kind, item))) throw error;
        await update();
      }
    }
    await this.onWrite?.();
  }

  async listDue(kinds: string[], now: string): Promise<SavedScheduleRecord[]> {
    if (kinds.length === 0) return [];
    return this.context.drizzle
      .select()
      .from(savedSchedules)
      .where(
        and(
          inArray(savedSchedules.kind, kinds),
          lte(savedSchedules.nextRunAt, now),
        ),
      )
      .orderBy(savedSchedules.nextRunAt, savedSchedules.id);
  }

  /**
   * Moves a due row on, or drops it when it has no next run. False when it
   * was changed or taken meanwhile.
   */
  async advance(
    row: SavedScheduleRecord,
    nextRunAt: string | null,
    lastRunAt: string | null,
  ): Promise<boolean> {
    const { drizzle } = this.context;
    const same = and(
      eq(savedSchedules.id, row.id),
      eq(savedSchedules.timing, row.timing),
      eq(savedSchedules.nextRunAt, row.nextRunAt),
    );
    const result = nextRunAt
      ? await drizzle
          .update(savedSchedules)
          .set({ nextRunAt, lastRunAt })
          .where(same)
      : await drizzle.delete(savedSchedules).where(same);
    const moved = rowsAffected(result) > 0;
    if (moved) await this.onWrite?.();
    return moved;
  }

  async delete(kind: string, item: string): Promise<void> {
    const result = await this.context.drizzle
      .delete(savedSchedules)
      .where(match(kind, item));
    if (rowsAffected(result) > 0) await this.onWrite?.();
  }
}

function match(kind: string, item: string) {
  return and(eq(savedSchedules.kind, kind), eq(savedSchedules.item, item));
}
