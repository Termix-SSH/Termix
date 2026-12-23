/** Held alerts, pending repeats and maintenance windows. */

import { and, asc, eq, inArray, isNotNull, isNull, lt, lte } from "drizzle-orm";
import type { FeatureDatabase, FeatureTable } from "../types.js";
import type { Followup } from "./routing.js";
import {
  channels as channelsDef,
  followups as followupsDef,
  held as heldDef,
  maintenance as maintenanceDef,
} from "./tables.js";

export type HeldKind = "maintenance" | "quiet" | "summary";

export interface HeldRow {
  id: number;
  userId: string;
  itemId: number;
  channelId: number | null;
  kind: HeldKind;
  createdAt: string;
}

export interface FollowupRow extends Followup {
  id: number;
  userId: string;
  itemId: number;
  nextAt: number;
}

export interface MaintenanceRow {
  id: number;
  userId: string;
  hostId: number | null;
  folder: string | null;
  reason: string | null;
  startsAt: string | null;
  endsAt: string | null;
  days: string | null;
  fromTime: string | null;
  toTime: string | null;
  zone: string | null;
  createdAt: string;
}

interface StoredFollowup {
  id: number;
  userId: string;
  itemId: number;
  channelIds: string;
  escalateChannelId: number | null;
  everyMinutes: number;
  remaining: number;
  nextAt: string;
}

function toFollowup(row: StoredFollowup): FollowupRow {
  let channelIds: number[] = [];
  try {
    channelIds = (JSON.parse(row.channelIds) as unknown[]).map(Number);
  } catch {
    // Nothing to repeat to.
  }
  return {
    id: Number(row.id),
    userId: row.userId,
    itemId: Number(row.itemId),
    channelIds: channelIds.filter(Number.isInteger),
    escalateChannelId:
      row.escalateChannelId == null ? null : Number(row.escalateChannelId),
    everyMinutes: Number(row.everyMinutes),
    remaining: Number(row.remaining),
    nextAt: Date.parse(row.nextAt),
  };
}

export type TimedRepository = ReturnType<typeof createTimedRepository>;

export function createTimedRepository(db: FeatureDatabase) {
  const held = db.define<HeldRow>(heldDef);
  const followups = db.define<StoredFollowup>(followupsDef);
  const maintenance = db.define<MaintenanceRow>(maintenanceDef);
  const channels = db.define<{
    id: number;
    userId: string;
    summary: string | null;
    lastSummaryAt: string | null;
  }>(channelsDef);

  async function insertId(
    table: FeatureTable<{ id: number }>,
    values: Record<string, unknown>,
  ): Promise<number> {
    const drizzle = db.client();
    if (db.dialect === "mysql") {
      const result = await drizzle.insert(table).values(values);
      const header = Array.isArray(result) ? result[0] : result;
      return Number(header?.insertId);
    }
    const rows = await drizzle
      .insert(table)
      .values(values)
      .returning({ id: table.id });
    return Number(rows[0].id);
  }

  return {
    async hold(
      userId: string,
      itemId: number,
      kind: HeldKind,
      channelIds: (number | null)[],
    ): Promise<void> {
      if (!channelIds.length) return;
      const createdAt = new Date().toISOString();
      const drizzle = db.client();
      for (const channelId of channelIds) {
        await drizzle
          .insert(held)
          .values({ userId, itemId, channelId, kind, createdAt });
      }
      await db.persist();
    },

    async listHeld(kind: HeldKind): Promise<HeldRow[]> {
      const drizzle = db.client();
      return drizzle
        .select()
        .from(held)
        .where(eq(held.kind, kind))
        .orderBy(asc(held.id));
    },

    async dropHeld(ids: number[]): Promise<void> {
      if (!ids.length) return;
      const drizzle = db.client();
      await drizzle.delete(held).where(inArray(held.id, ids));
      await db.persist();
    },

    /** Every channel that sends a summary, whoever owns it. */
    async summaryChannels(): Promise<
      { userId: string; channelId: number }[]
    > {
      const drizzle = db.client();
      const rows = await drizzle
        .select({ id: channels.id, userId: channels.userId })
        .from(channels)
        .where(isNotNull(channels.summary));
      return rows.map((row) => ({
        userId: row.userId,
        channelId: Number(row.id),
      }));
    },

    async setLastSummary(channelId: number, at: string): Promise<void> {
      const drizzle = db.client();
      await drizzle
        .update(channels)
        .set({ lastSummaryAt: at })
        .where(eq(channels.id, channelId));
      await db.persist();
    },

    async addFollowup(
      userId: string,
      itemId: number,
      followup: Followup,
      nextAt: number,
    ): Promise<void> {
      const drizzle = db.client();
      await drizzle.insert(followups).values({
        userId,
        itemId,
        channelIds: JSON.stringify(followup.channelIds),
        escalateChannelId: followup.escalateChannelId,
        everyMinutes: followup.everyMinutes,
        remaining: followup.remaining,
        nextAt: new Date(nextAt).toISOString(),
      });
      await db.persist();
    },

    async dueFollowups(now: number): Promise<FollowupRow[]> {
      const drizzle = db.client();
      const rows = await drizzle
        .select()
        .from(followups)
        .where(lte(followups.nextAt, new Date(now).toISOString()))
        .orderBy(asc(followups.id))
        .limit(500);
      return rows.map(toFollowup);
    },

    async updateFollowup(
      id: number,
      followup: Followup & { nextAt: number },
    ): Promise<void> {
      const drizzle = db.client();
      await drizzle
        .update(followups)
        .set({
          remaining: followup.remaining,
          nextAt: new Date(followup.nextAt).toISOString(),
        })
        .where(eq(followups.id, id));
      await db.persist();
    },

    async dropFollowup(id: number): Promise<void> {
      const drizzle = db.client();
      await drizzle.delete(followups).where(eq(followups.id, id));
      await db.persist();
    },

    async listMaintenance(): Promise<MaintenanceRow[]> {
      const drizzle = db.client();
      return drizzle.select().from(maintenance).orderBy(asc(maintenance.id));
    },

    async getMaintenance(id: number): Promise<MaintenanceRow | null> {
      const drizzle = db.client();
      const [row] = await drizzle
        .select()
        .from(maintenance)
        .where(eq(maintenance.id, id));
      return row ?? null;
    },

    async addMaintenance(
      values: Omit<MaintenanceRow, "id" | "createdAt">,
    ): Promise<number> {
      const id = await insertId(maintenance, {
        ...values,
        createdAt: new Date().toISOString(),
      });
      await db.persist();
      return id;
    },

    async endMaintenance(id: number, endsAt: string): Promise<void> {
      const drizzle = db.client();
      await drizzle
        .update(maintenance)
        .set({ endsAt })
        .where(eq(maintenance.id, id));
      await db.persist();
    },

    async deleteMaintenance(id: number): Promise<void> {
      const drizzle = db.client();
      await drizzle.delete(maintenance).where(eq(maintenance.id, id));
      await db.persist();
    },

    /** Windows that ran once and ended before `before`. */
    async pruneMaintenance(before: string): Promise<void> {
      const drizzle = db.client();
      await drizzle
        .delete(maintenance)
        .where(and(lt(maintenance.endsAt, before), isNull(maintenance.days)));
      await db.persist({ lazy: true });
    },
  };
}
