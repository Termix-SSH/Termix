import { and, asc, desc, eq, gte, inArray, lt, max } from "drizzle-orm";
import {
  buildSegments,
  type HistoryChange,
  type StoredState,
} from "../../../types/host-status/history.js";
import { formatSqlTimestamp as sqlTimestamp } from "../../database/repositories/sql-timestamp.js";
import { insertId } from "../shared/insert-id.js";
import type { FeatureDatabase } from "../types.js";
import type { RecorderStore } from "./recorder.js";
import { statusChanges } from "./tables.js";

interface ChangeRow {
  id: number;
  hostId: number;
  ts: string;
  state: string;
  downShare: number | null;
}

const parse = (ts: string) => Date.parse(`${ts.replace(" ", "T")}Z`);

const toChange = (row: {
  ts: string;
  state: string;
  downShare: number | null;
}): HistoryChange => ({
  at: parse(row.ts),
  state: row.state as StoredState,
  down: row.downShare,
});

export type StatusHistoryRepository = ReturnType<
  typeof createStatusHistoryRepository
>;

export function createStatusHistoryRepository(db: FeatureDatabase) {
  const table = db.define<ChangeRow>(statusChanges);
  const persist = () => db.persist({ lazy: true });

  async function latest(hostId: number) {
    const rows = await db
      .client()
      .select()
      .from(table)
      .where(eq(table.hostId, hostId))
      .orderBy(desc(table.ts), desc(table.id))
      .limit(1);
    return rows[0] ? toChange(rows[0] as ChangeRow) : null;
  }

  const store: RecorderStore = {
    latest,

    async latestAll() {
      const newest = db
        .client()
        .select({ id: max(table.id) })
        .from(table)
        .groupBy(table.hostId);
      const ids = (await newest).map((row) => Number(row.id));
      const out: Array<{ hostId: number; state: StoredState; at: number }> = [];
      for (let i = 0; i < ids.length; i += 500) {
        const rows = await db
          .client()
          .select()
          .from(table)
          .where(inArray(table.id, ids.slice(i, i + 500)));
        for (const row of rows as ChangeRow[]) {
          const change = toChange(row);
          out.push({
            hostId: Number(row.hostId),
            state: change.state,
            at: change.at,
          });
        }
      }
      return out;
    },

    async add(hostId, at, state, down) {
      const id = await insertId(db, table, {
        hostId,
        ts: sqlTimestamp(new Date(at)),
        state,
        ...(down === undefined ? {} : { downShare: down }),
      });
      await persist();
      return id;
    },

    async setDown(id, down) {
      await db
        .client()
        .update(table)
        .set({ downShare: down })
        .where(eq(table.id, id));
      await persist();
    },
  };

  /** The changes that decide `from` to now for each host, oldest first. */
  async function changesSince(
    hostIds: number[],
    from: number,
  ): Promise<Map<number, HistoryChange[]>> {
    const start = sqlTimestamp(new Date(from));
    const out = new Map<number, HistoryChange[]>();
    const add = (rows: ChangeRow[]) => {
      for (const row of rows) {
        const hostId = Number(row.hostId);
        const list = out.get(hostId);
        if (list) list.push(toChange(row));
        else out.set(hostId, [toChange(row)]);
      }
    };
    for (let i = 0; i < hostIds.length; i += 500) {
      const mine = inArray(table.hostId, hostIds.slice(i, i + 500));
      // Rows are only added, one at a time, so the highest id is the newest.
      const last = db
        .client()
        .select({ id: max(table.id) })
        .from(table)
        .where(and(mine, lt(table.ts, start)))
        .groupBy(table.hostId);
      add(
        await db.client().select().from(table).where(inArray(table.id, last)),
      );
      add(
        await db
          .client()
          .select()
          .from(table)
          .where(and(mine, gte(table.ts, start)))
          .orderBy(asc(table.ts), asc(table.id)),
      );
    }
    return out;
  }

  return {
    ...store,
    changesSince,

    async segments(hostIds: number[], from: number, to: number) {
      const changes = await changesSince(hostIds, from);
      return new Map(
        hostIds.map((id) => [
          id,
          buildSegments(changes.get(id) ?? [], from, to),
        ]),
      );
    },

    /**
     * Drops rows older than the cutoff, keeping the last one of each host:
     * it still says what state the host was in.
     */
    async prune(cutoff: number): Promise<void> {
      const rows = await db
        .client()
        .select({ id: table.id, hostId: table.hostId })
        .from(table)
        .where(lt(table.ts, sqlTimestamp(new Date(cutoff))))
        .orderBy(desc(table.ts), desc(table.id));
      const seen = new Set<number>();
      const old: number[] = [];
      for (const row of rows) {
        const hostId = Number(row.hostId);
        if (seen.has(hostId)) old.push(Number(row.id));
        else seen.add(hostId);
      }
      for (let i = 0; i < old.length; i += 500) {
        await db
          .client()
          .delete(table)
          .where(inArray(table.id, old.slice(i, i + 500)));
      }
      if (old.length) await persist();
    },
  };
}
