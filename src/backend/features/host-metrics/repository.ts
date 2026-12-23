import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableName,
  gt,
  gte,
  lt,
  lte,
  notInArray,
  type SQL,
} from "drizzle-orm";
import { int, longtext, mysqlTable, varchar } from "drizzle-orm/mysql-core";
import { KEY_LENGTH } from "../../plugins/sdk/db.js";
import { MAX_TEMPLATES } from "../../../types/host-metrics/layout-templates.js";
import {
  hostHealthChecks,
  hostHealthHistory,
  hostMetricsHistory,
  hostMetricsPreferences,
  layoutTemplates,
} from "./tables.js";
import type { FeatureDatabase, FeatureTable } from "../types.js";

interface HealthResultInput {
  checkId: string;
  ok: boolean;
  latencyMs: number | null;
  detail: string;
}

export interface HealthHistoryRow {
  checkId: string;
  ts: string;
  ok: boolean;
  latencyMs: number | null;
  detail: string | null;
}

export interface HealthChecksRow {
  userId: string;
  hostId: number;
  checks: string;
  intervalSeconds: number;
}

export interface LayoutTemplateRow {
  id: number;
  name: string;
  layout: string;
}

interface MetricsHistoryInput {
  hostId: number;
  cpuPercent: number | null;
  memPercent: number | null;
  swapPercent?: number | null;
  diskPercent: number | null;
  netRxBytes: number | null;
  netTxBytes: number | null;
}

export interface MetricsHistoryRow {
  ts: string;
  cpuPercent: number | null;
  memPercent: number | null;
  swapPercent?: number | null;
  diskPercent: number | null;
  netRxBytes: number | null;
  netTxBytes: number | null;
}

/** Columns every table kept per user and host has. */
interface Saved {
  id: number;
  userId: string;
  hostId: number;
  createdAt: string;
  updatedAt: string;
}
type LayoutRow = Saved & { layout: string; syncId: string | null };
type ChecksRow = Saved & HealthChecksRow;
type HealthRow = HealthHistoryRow & Pick<Saved, "id" | "userId" | "hostId">;
type SampleRow = MetricsHistoryRow & Pick<Saved, "id" | "hostId">;
type TemplateRow = LayoutTemplateRow & {
  userId: string;
  syncId: string | null;
};

/** What the MySQL driver has instead of RETURNING. */
interface MySqlInsertedId {
  $returningId(): Promise<Array<{ id: number }>>;
}

/** Timestamps are text in `YYYY-MM-DD HH:MM:SS` UTC, which sorts in time order. */
export function sqlTimestamp(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

export type HostMetricsRepository = ReturnType<
  typeof createHostMetricsRepository
>;

/**
 * Config upserts read the row by its unique (user, host) pair first.
 */
const SAMPLE_GAP_MS = 55_000;
const PRUNE_GAP_MS = 10 * 60_000;
const HISTORY_PERSIST_GAP_MS = 5 * 60_000;

export function createHostMetricsRepository(db: FeatureDatabase) {
  const sampleTimes = new Map<number, { written: number; pruned: number }>();
  let lastHistoryPersist = 0;
  const preferences = db.define<LayoutRow>(hostMetricsPreferences);
  const checks = db.define<ChecksRow>(hostHealthChecks);
  const health = db.define<HealthRow>(hostHealthHistory);
  const history = db.define<SampleRow>(hostMetricsHistory);
  const definedTemplates = db.define<TemplateRow>(layoutTemplates);
  // define returns sqlite-core tables; MySQL $returningId needs native autoIncrement metadata.
  const templates =
    db.dialect === "mysql"
      ? (mysqlTable(getTableName(definedTemplates), {
          id: int("id").primaryKey().autoincrement(),
          userId: varchar("user_id", { length: KEY_LENGTH }).notNull(),
          name: varchar("name", { length: 100 }).notNull(),
          layout: longtext("layout").notNull(),
        }) as unknown as typeof definedTemplates)
      : definedTemplates;
  // shortcut: cap serialization is per backend instance; use DB locking before multi-process writers.
  const templateCreates = new Map<string, Promise<LayoutTemplateRow | null>>();
  async function findOne<Row extends Saved>(
    table: FeatureTable<Row>,
    userId: string,
    hostId: number,
  ) {
    const drizzle = db.client();
    const rows = await drizzle
      .select()
      .from(table)
      .where(and(eq(table.userId, userId), eq(table.hostId, hostId)))
      .limit(1);
    return (rows[0] as Row | undefined) ?? null;
  }

  async function upsert(
    table: FeatureTable<Saved>,
    userId: string,
    hostId: number,
    values: Partial<LayoutRow & ChecksRow>,
  ) {
    const drizzle = db.client();
    const now = sqlTimestamp(new Date());
    const existing = await findOne(table, userId, hostId);
    if (existing) {
      await drizzle
        .update(table)
        .set({ ...values, updatedAt: now })
        .where(eq(table.id, existing.id));
    } else {
      await drizzle.insert(table).values({
        ...values,
        userId,
        hostId,
        createdAt: now,
        updatedAt: now,
      });
    }
    await db.persist();
  }

  async function readChecks(where?: SQL): Promise<HealthChecksRow[]> {
    const rows = await db
      .client()
      .select({
        userId: checks.userId,
        hostId: checks.hostId,
        checks: checks.checks,
        intervalSeconds: checks.intervalSeconds,
      })
      .from(checks)
      .where(where);
    return rows.map((row) => ({
      userId: String(row.userId),
      hostId: Number(row.hostId),
      checks: String(row.checks ?? ""),
      intervalSeconds: Number(row.intervalSeconds) || 0,
    }));
  }

  return {
    /** The tables desktop sync reads and writes directly. */
    syncTables: { preferences, templates: definedTemplates },

    async findLayout(userId: string, hostId: number): Promise<string | null> {
      return (await findOne(preferences, userId, hostId))?.layout ?? null;
    },

    saveLayout(userId: string, hostId: number, layout: string) {
      return upsert(preferences, userId, hostId, { layout });
    },

    async findChecks(
      userId: string,
      hostId: number,
    ): Promise<{ checks: string; intervalSeconds: number } | null> {
      return findOne(checks, userId, hostId);
    },

    saveChecks(
      userId: string,
      hostId: number,
      json: string,
      intervalSeconds: number,
    ) {
      return upsert(checks, userId, hostId, { checks: json, intervalSeconds });
    },

    /** Every saved layout of one user, for export. */
    async listUserLayouts(
      userId: string,
    ): Promise<Array<{ hostId: number; layout: string }>> {
      const drizzle = db.client();
      const rows = await drizzle
        .select({ hostId: preferences.hostId, layout: preferences.layout })
        .from(preferences)
        .where(eq(preferences.userId, userId));
      return rows.map((row) => ({
        hostId: Number(row.hostId),
        layout: String(row.layout ?? ""),
      }));
    },

    /** Import: adds old samples that are not already stored. */
    async importSamples(
      hostId: number,
      rows: MetricsHistoryRow[],
    ): Promise<number> {
      if (rows.length === 0) return 0;
      const drizzle = db.client();
      const times = rows.map((row) => row.ts).sort();
      const have = new Set<string>(
        (
          await drizzle
            .select({ ts: history.ts })
            .from(history)
            .where(
              and(
                eq(history.hostId, hostId),
                gte(history.ts, times[0]),
                lte(history.ts, times[times.length - 1]),
              ),
            )
        ).map((row) => row.ts),
      );
      const fresh = rows.filter((row) => !have.has(row.ts));
      for (let i = 0; i < fresh.length; i += 200) {
        await drizzle
          .insert(history)
          .values(fresh.slice(i, i + 200).map((row) => ({ ...row, hostId })));
      }
      if (fresh.length) await db.persist({ lazy: true });
      return fresh.length;
    },

    /** Import: adds old health results that are not already stored. */
    async importHealth(
      userId: string,
      hostId: number,
      rows: HealthHistoryRow[],
    ): Promise<number> {
      if (rows.length === 0) return 0;
      const drizzle = db.client();
      const have = new Set<string>(
        (
          await drizzle
            .select({ ts: health.ts, checkId: health.checkId })
            .from(health)
            .where(and(eq(health.userId, userId), eq(health.hostId, hostId)))
        ).map((row) => `${row.checkId}|${row.ts}`),
      );
      const fresh = rows.filter((row) => !have.has(`${row.checkId}|${row.ts}`));
      for (let i = 0; i < fresh.length; i += 200) {
        await drizzle
          .insert(health)
          .values(
            fresh.slice(i, i + 200).map((row) => ({ ...row, userId, hostId })),
          );
      }
      if (fresh.length) await db.persist({ lazy: true });
      return fresh.length;
    },

    async listTemplates(userId: string): Promise<LayoutTemplateRow[]> {
      const drizzle = db.client();
      return drizzle
        .select({
          id: templates.id,
          name: templates.name,
          layout: templates.layout,
        })
        .from(templates)
        .where(eq(templates.userId, userId))
        .orderBy(asc(templates.id));
    },

    async findTemplate(
      userId: string,
      id: number,
    ): Promise<LayoutTemplateRow | null> {
      const drizzle = db.client();
      const rows = await drizzle
        .select({
          id: templates.id,
          name: templates.name,
          layout: templates.layout,
        })
        .from(templates)
        .where(and(eq(templates.userId, userId), eq(templates.id, id)))
        .limit(1);
      return rows[0] ?? null;
    },

    async createTemplate(
      userId: string,
      values: Omit<LayoutTemplateRow, "id">,
    ): Promise<LayoutTemplateRow | null> {
      const pending = (templateCreates.get(userId) ?? Promise.resolve())
        .catch(() => {})
        .then(async () => {
          const drizzle = db.client();
          const [total] = await drizzle
            .select({ value: count() })
            .from(templates)
            .where(eq(templates.userId, userId));
          if (total.value >= MAX_TEMPLATES) return null;
          const insert = drizzle
            .insert(templates)
            .values({ userId, ...values });
          const [row] = await (db.dialect === "mysql"
            ? (insert as unknown as MySqlInsertedId).$returningId()
            : insert.returning({ id: templates.id }));
          await db.persist();
          return { id: Number(row.id), ...values };
        });
      templateCreates.set(userId, pending);
      try {
        return await pending;
      } finally {
        if (templateCreates.get(userId) === pending)
          templateCreates.delete(userId);
      }
    },

    async deleteTemplate(userId: string, id: number): Promise<void> {
      const drizzle = db.client();
      await drizzle
        .delete(templates)
        .where(and(eq(templates.userId, userId), eq(templates.id, id)));
      await db.persist();
    },

    /** One user's saved sets of checks, for the dashboard summary. */
    listUserChecks: (userId: string) => readChecks(eq(checks.userId, userId)),

    /** Every saved set of checks, for the scheduler. */
    listAllChecks: () => readChecks(),

    /** Adds results and keeps only the newest `keep` rows for the host. */
    async recordHealth(
      userId: string,
      hostId: number,
      results: HealthResultInput[],
      keep: number,
    ): Promise<void> {
      if (results.length === 0) return;
      const drizzle = db.client();
      const ts = sqlTimestamp(new Date());
      await drizzle
        .insert(health)
        .values(results.map((result) => ({ ...result, userId, hostId, ts })));
      const scope = and(eq(health.userId, userId), eq(health.hostId, hostId));
      const retained = await drizzle
        .select({ id: health.id })
        .from(health)
        .where(scope)
        .orderBy(desc(health.ts), desc(health.id))
        .limit(keep);
      await drizzle.delete(health).where(
        retained.length
          ? and(
              scope,
              notInArray(
                health.id,
                retained.map((row) => row.id),
              ),
            )
          : scope,
      );
      await db.persist({ lazy: true });
    },

    async listHealth(
      userId: string,
      hostId: number,
      limit: number,
    ): Promise<HealthHistoryRow[]> {
      const drizzle = db.client();
      const rows = await drizzle
        .select()
        .from(health)
        .where(and(eq(health.userId, userId), eq(health.hostId, hostId)))
        .orderBy(desc(health.ts), desc(health.id))
        .limit(limit);
      return rows.map((row) => ({
        checkId: row.checkId as string,
        ts: row.ts as string,
        ok: Boolean(row.ok),
        latencyMs: (row.latencyMs as number | null) ?? null,
        detail: (row.detail as string | null) ?? null,
      }));
    },

    /**
     * Keeps at most one sample a minute per host and drops the ones past the
     * retention, so history stays small.
     */
    async recordSample(
      input: MetricsHistoryInput,
      retentionDays: number,
    ): Promise<void> {
      const nowMs = Date.now();
      const last = sampleTimes.get(input.hostId);
      if (last && nowMs - last.written < SAMPLE_GAP_MS) return;
      const drizzle = db.client();
      const now = new Date(nowMs);
      await drizzle.insert(history).values({ ...input, ts: sqlTimestamp(now) });
      const entry = last ?? { written: nowMs, pruned: 0 };
      entry.written = nowMs;
      sampleTimes.set(input.hostId, entry);
      if (nowMs - entry.pruned >= PRUNE_GAP_MS) {
        entry.pruned = nowMs;
        const cutoff = new Date(nowMs - retentionDays * 86_400_000);
        await drizzle
          .delete(history)
          .where(
            and(
              eq(history.hostId, input.hostId),
              lt(history.ts, sqlTimestamp(cutoff)),
            ),
          );
      }
      if (nowMs - lastHistoryPersist >= HISTORY_PERSIST_GAP_MS) {
        lastHistoryPersist = nowMs;
        await db.persist({ lazy: true });
      }
    },

    /** The host is gone, and its samples went with it. */
    forgetHost(hostId: number): void {
      sampleTimes.delete(hostId);
    },

    async listSamples(
      hostId: number,
      fromTs: string,
      toTs: string,
    ): Promise<MetricsHistoryRow[]> {
      const drizzle = db.client();
      return drizzle
        .select({
          ts: history.ts,
          cpuPercent: history.cpuPercent,
          memPercent: history.memPercent,
          swapPercent: history.swapPercent,
          diskPercent: history.diskPercent,
          netRxBytes: history.netRxBytes,
          netTxBytes: history.netTxBytes,
        })
        .from(history)
        .where(
          and(
            eq(history.hostId, hostId),
            gte(history.ts, fromTs),
            lte(history.ts, toTs),
          ),
        )
        .orderBy(asc(history.ts));
    },

    /** The next `limit` samples after `after`, for the CSV export. */
    async pageSamples(
      hostId: number,
      fromTs: string,
      toTs: string,
      after: string,
      limit: number,
    ): Promise<MetricsHistoryRow[]> {
      return db
        .client()
        .select({
          ts: history.ts,
          cpuPercent: history.cpuPercent,
          memPercent: history.memPercent,
          swapPercent: history.swapPercent,
          diskPercent: history.diskPercent,
          netRxBytes: history.netRxBytes,
          netTxBytes: history.netTxBytes,
        })
        .from(history)
        .where(
          and(
            eq(history.hostId, hostId),
            gte(history.ts, fromTs),
            lte(history.ts, toTs),
            gt(history.ts, after),
          ),
        )
        .orderBy(asc(history.ts))
        .limit(limit);
    },

    /** One column over a range, which is all a comparison reads. */
    async listValues(
      hostId: number,
      column: Exclude<keyof MetricsHistoryRow, "ts">,
      fromTs: string,
      toTs: string,
    ): Promise<Array<{ ts: string; value: number | null }>> {
      return db
        .client()
        .select({ ts: history.ts, value: history[column] })
        .from(history)
        .where(
          and(
            eq(history.hostId, hostId),
            gte(history.ts, fromTs),
            lte(history.ts, toTs),
          ),
        )
        .orderBy(asc(history.ts)) as Promise<
        Array<{ ts: string; value: number | null }>
      >;
    },
  };
}
