import {
  and,
  asc,
  desc,
  eq,
  gte,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { FeatureContext } from "../types.js";
import type { RecordingSort } from "../../../types/session-recording/api.js";
import { recordingAccess, sessionRecordings } from "./tables.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
// ctx.db.define hands the table back untyped. Typed at this module's edge.
type Table = any;
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface RecordingRow {
  id: number;
  hostId: number | null;
  userId: string | null;
  username: string | null;
  startedAt: string;
  endedAt: string | null;
  duration: number | null;
  recordingPath: string | null;
  protocol: string;
  format: string | null;
  terminatedByOwner: boolean | null;
  terminationReason: string | null;
  wrappedKey: string | null;
  sha256: string | null;
  hold: boolean;
  flags: string | null;
  target: string | null;
  sizeBytes: number | null;
  cutShort: string | null;
}

export type NewRecording = Pick<
  RecordingRow,
  | "hostId"
  | "userId"
  | "startedAt"
  | "protocol"
  | "format"
  | "wrappedKey"
  | "target"
> & { recordingPath: string };

export interface RecordingFilters {
  userId?: string;
  hostId?: number;
  protocol?: string;
  from?: string;
  to?: string;
  /** Part of a host name, a person or a type. */
  search?: string;
  sort?: RecordingSort;
  ascending?: boolean;
  limit?: number;
  offset?: number;
}

export type AccessAction =
  "viewed" | "downloaded" | "verified" | "hold-on" | "hold-off";

export type RecordingRepository = ReturnType<typeof createRepository>;

/** Written without RETURNING so it runs the same on all three engines. */
export function createRepository(ctx: Pick<FeatureContext, "db">) {
  const { db } = ctx;
  const table: Table = db.define(sessionRecordings);
  const access: Table = db.define(recordingAccess);

  const usernameFor = async (userId: string | null): Promise<string | null> => {
    if (!userId) return null;
    const rows = await db
      .client()
      .select({ username: sql<string>`username` })
      .from(sql`users`)
      .where(sql`id = ${userId}`);
    return rows[0]?.username ?? null;
  };

  /** A quick connect names no saved host, and the column is a foreign key. */
  const knownHost = async (hostId: number | null): Promise<number | null> => {
    if (!hostId) return null;
    const rows = await db
      .client()
      .select({ id: sql<number>`id` })
      .from(sql`ssh_data`)
      .where(sql`id = ${hostId}`);
    return rows.length > 0 ? hostId : null;
  };

  /** A host's name now, or its address when it has none. */
  const hostNameOf = async (hostId: number): Promise<string | null> => {
    for (const column of [sql<string>`name`, sql<string>`ip`]) {
      const rows = await db
        .client()
        .select({ value: column })
        .from(sql`ssh_data`)
        .where(sql`id = ${hostId}`);
      if (rows.length === 0) return null;
      if (rows[0].value) return rows[0].value;
    }
    return null;
  };

  const update = async (id: number, values: Partial<RecordingRow>) => {
    await db.client().update(table).set(values).where(eq(table.id, id));
    await db.persist();
  };

  const matching = (filters: RecordingFilters): SQL | undefined => {
    const where: Array<SQL | undefined> = [];
    if (filters.userId) where.push(eq(table.userId, filters.userId));
    if (filters.hostId) where.push(eq(table.hostId, filters.hostId));
    if (filters.protocol) where.push(eq(table.protocol, filters.protocol));
    if (filters.from) where.push(gte(table.startedAt, filters.from));
    if (filters.to) where.push(lte(table.startedAt, filters.to));
    if (filters.search) {
      const text = filters.search.toLowerCase().replace(/[!%_]/g, "!$&");
      const like = (column: unknown) =>
        sql`lower(${column}) like ${`%${text}%`} escape '!'`;
      where.push(
        or(
          like(table.target),
          like(table.username),
          like(table.protocol),
          // Rows made before 27.1 don't say what they were connected to.
          and(
            isNull(table.target),
            sql`${table.hostId} in (select id from ssh_data where ${like(sql`name`)})`,
          ),
        ),
      );
    }
    return and(...where);
  };

  return {
    hostNameOf,
    update,

    /** Inserts a row and returns its id, read back by its unique file path. */
    async create(input: NewRecording): Promise<number> {
      await db
        .client()
        .insert(table)
        .values({
          ...input,
          hostId: await knownHost(input.hostId),
          username: await usernameFor(input.userId),
        });
      const rows = await db
        .client()
        .select({ id: table.id })
        .from(table)
        .where(eq(table.recordingPath, input.recordingPath))
        .orderBy(desc(table.id))
        .limit(1);
      await db.persist();
      return rows[0].id;
    },

    async findById(id: number): Promise<RecordingRow | null> {
      const rows = await db
        .client()
        .select()
        .from(table)
        .where(eq(table.id, id))
        .limit(1);
      return rows[0] ?? null;
    },

    async list(filters: RecordingFilters): Promise<RecordingRow[]> {
      const column = table[filters.sort ?? "startedAt"];
      const order = filters.ascending ? asc : desc;
      return db
        .client()
        .select()
        .from(table)
        .where(matching(filters))
        .orderBy(order(column), desc(table.id))
        .limit(Math.min(Math.max(filters.limit ?? 200, 1), 1000))
        .offset(Math.max(filters.offset ?? 0, 0));
    },

    async count(filters: RecordingFilters): Promise<number> {
      const rows = await db
        .client()
        .select({ total: sql<number>`count(*)` })
        .from(table)
        .where(matching(filters));
      return Number(rows[0].total);
    },

    /** Rows still open: live ones, and what a crash left behind. */
    async unfinished(): Promise<RecordingRow[]> {
      return db.client().select().from(table).where(isNull(table.endedAt));
    },

    async startedBefore(cutoff: string): Promise<RecordingRow[]> {
      return db
        .client()
        .select()
        .from(table)
        .where(and(lt(table.startedAt, cutoff), eq(table.hold, false)));
    },

    /** Every finished recording, oldest first, to count what they take up. */
    async finished(): Promise<RecordingRow[]> {
      return db
        .client()
        .select()
        .from(table)
        .where(isNotNull(table.endedAt))
        .orderBy(asc(table.startedAt), asc(table.id));
    },

    async remove(id: number): Promise<void> {
      await db.client().delete(table).where(eq(table.id, id));
      await db.persist();
    },

    /** A recording outlives the account; username keeps saying whose it was. */
    async forgetUser(userId: string): Promise<void> {
      await db
        .client()
        .update(table)
        .set({ userId: null })
        .where(eq(table.userId, userId));
      await db.persist();
    },

    async addAccess(entry: {
      recordingId: number;
      userId: string | null;
      username: string | null;
      action: AccessAction;
      ip: string | null;
    }): Promise<void> {
      await db
        .client()
        .insert(access)
        .values({ ...entry, at: new Date().toISOString() });
      await db.persist({ lazy: true });
    },

    async listAccess(recordingId: number) {
      return db
        .client()
        .select()
        .from(access)
        .where(eq(access.recordingId, recordingId))
        .orderBy(desc(access.id))
        .limit(200);
    },
  };
}
