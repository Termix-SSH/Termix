import { and, asc, desc, eq, gte, inArray, lt, max } from "drizzle-orm";
import {
  buildSegments,
  type HistoryChange,
  type StoredState,
} from "../../../types/host-status/history.js";
import { formatSqlTimestamp as sqlTimestamp } from "../../database/repositories/sql-timestamp.js";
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

interface MySqlInsertedId {
  $returningId(): Promise<Array<{ id: number }>>;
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

  async function latest(hostId: number, before?: number) {
    const rows = await db
      .client()
      .select()
      .from(table)
      .where(
        before === undefined
          ? eq(table.hostId, hostId)
          : and(
              eq(table.hostId, hostId),
              lt(table.ts, sqlTimestamp(new Date(before))),
            ),
      )
      .orderBy(desc(table.ts), desc(table.id))
      .limit(1);
    return rows[0] ? toChange(rows[0] as ChangeRow) : null;
  }

  const store: RecorderStore = {
    latest: (hostId) => latest(hostId),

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
      const insert = db
        .client()
        .insert(table)
        .values({
          hostId,
          ts: sqlTimestamp(new Date(at)),
          state,
          ...(down === undefined ? {} : { downShare: down }),
        });
      let id: number;
      if (db.dialect === "mysql") {
        // define() builds a sqlite table, so the id is read back instead.
        await insert;
        const rows = await db
          .client()
          .select({ id: max(table.id) })
          .from(table)
          .where(eq(table.hostId, hostId));
        id = Number(rows[0]?.id);
      } else {
        const rows = await (
          insert as unknown as {
            returning: (
              fields: unknown,
            ) => Promise<Array<MySqlInsertedId | { id: number }>>;
          }
        ).returning({ id: table.id });
        id = Number((rows[0] as { id: number }).id);
      }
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

  /** The changes that decide `from` to now, oldest first. */
  async function changesSince(
    hostId: number,
    from: number,
  ): Promise<HistoryChange[]> {
    const rows = await db
      .client()
      .select()
      .from(table)
      .where(
        and(
          eq(table.hostId, hostId),
          gte(table.ts, sqlTimestamp(new Date(from))),
        ),
      )
      .orderBy(asc(table.ts), asc(table.id));
    const before = await latest(hostId, from);
    const changes = (rows as ChangeRow[]).map(toChange);
    return before ? [before, ...changes] : changes;
  }

  return {
    ...store,
    changesSince,

    async segments(hostId: number, from: number, to: number) {
      return buildSegments(await changesSince(hostId, from), from, to);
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
