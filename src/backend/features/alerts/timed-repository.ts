/** Held alerts, pending repeats and maintenance windows. */

import { and, asc, eq, inArray, isNotNull, isNull, lt, lte } from "drizzle-orm";
import { insertId } from "../shared/insert-id.js";
import type { FeatureDatabase } from "../types.js";
import type { Followup } from "./routing.js";
import {
  channels as channelsDef,
  followups as followupsDef,
  held as heldDef,
  maintenance as maintenanceDef,
} from "./tables.js";

export type HeldKind =
  | "maintenance"
  | "quiet"
  | "summary"
  /** A send that failed, waiting for its first, second or third retry. */
  | `retry${number}`;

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
    },

    /** Every channel that sends a summary, whoever owns it. */
    async summaryChannels(): Promise<{ userId: string; channelId: number }[]> {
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
    },

    /** Puts an alert's next repeat one full wait after `now`. */
    async delayFollowups(
      userId: string,
      itemId: number,
      now: number,
    ): Promise<void> {
      const drizzle = db.client();
      const rows = await drizzle
        .select()
        .from(followups)
        .where(
          and(eq(followups.userId, userId), eq(followups.itemId, itemId)),
        );
      for (const row of rows.map(toFollowup)) {
        const nextAt = now + row.everyMinutes * 60_000;
        await drizzle
          .update(followups)
          .set({ nextAt: new Date(nextAt).toISOString() })
          .where(eq(followups.id, row.id));
      }
    },

    async dropFollowup(id: number): Promise<void> {
      const drizzle = db.client();
      await drizzle.delete(followups).where(eq(followups.id, id));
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
      const id = await insertId(db, maintenance, {
        ...values,
        createdAt: new Date().toISOString(),
      });
      return id;
    },

    async endMaintenance(id: number, endsAt: string): Promise<void> {
      const drizzle = db.client();
      await drizzle
        .update(maintenance)
        .set({ endsAt })
        .where(eq(maintenance.id, id));
    },

    async deleteMaintenance(id: number): Promise<void> {
      const drizzle = db.client();
      await drizzle.delete(maintenance).where(eq(maintenance.id, id));
    },

    /** Windows that ran once and ended before `before`. */
    async pruneMaintenance(before: string): Promise<void> {
      const drizzle = db.client();
      await drizzle
        .delete(maintenance)
        .where(and(lt(maintenance.endsAt, before), isNull(maintenance.days)));
    },
  };
}
