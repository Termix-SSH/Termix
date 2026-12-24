import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  sql,
} from "drizzle-orm";
import type { PluginSecrets } from "../../plugins/sdk/backend.js";
import {
  CHANNEL_TYPES,
  isSeverity,
  type AlertItem,
  type AlertLink,
  type AlertRule,
  type ChannelDetail,
  type ChannelSummary,
  type ChannelType,
  type DeliveryResult,
  type Severity,
  type SummarySettings,
  type WeeklyWindow,
} from "../../../types/alerts/types.js";
import type { FeatureDatabase, FeatureTable } from "../types.js";
import {
  channels as channelsDef,
  dismissed as dismissedDef,
  followups as followupsDef,
  held as heldDef,
  items as itemsDef,
  maintenance as maintenanceDef,
  rules as rulesDef,
} from "./tables.js";

interface ChannelRow {
  id: number;
  userId: string;
  name: string;
  type: string;
  config: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  quiet: string | null;
  summary: string | null;
  lastSummaryAt: string | null;
}

interface ItemRow {
  id: number;
  userId: string;
  source: string;
  category: string;
  severity: string;
  title: string;
  body: string | null;
  link: string | null;
  context: string | null;
  dedupeKey: string | null;
  deliveries: string | null;
  readAt: string | null;
  createdAt: string;
  muted: boolean;
  problemKey: string | null;
  resolved: boolean;
}

interface RuleRow {
  id: number;
  userId: string;
  name: string;
  pattern: string;
  minSeverity: string;
  channelIds: string;
  enabled: boolean;
  createdAt: string;
  repeatMinutes: number;
  repeatCount: number;
  escalateChannelId: number | null;
}

interface DismissedRow {
  id: number;
  userId: string;
  alertId: string;
  dismissedAt: string;
}

interface NewItem {
  userId: string;
  source: string;
  category: string;
  severity: Severity;
  title: string;
  body?: string | null;
  link?: AlertLink | null;
  context?: Record<string, unknown> | null;
  dedupeKey?: string | null;
  createdAt?: string;
  muted?: boolean;
  problemKey?: string | null;
  resolved?: boolean;
}

interface ItemFilter {
  unread?: boolean;
  source?: string;
  severity?: Severity;
  limit?: number;
  beforeId?: number;
}

/** A channel with its config opened, for delivery. */
export interface DeliverableChannel {
  id: number;
  name: string;
  type: ChannelType;
  enabled: boolean;
  config: Record<string, unknown> | null;
  quiet: WeeklyWindow | null;
  summary: SummarySettings | null;
  lastSummaryAt: string | null;
  createdAt: string;
}

export type AlertsRepository = Awaited<
  ReturnType<typeof createAlertsRepository>
>;

type Sealer = Pick<PluginSecrets, "seal" | "unseal">;

function parseJson<T>(value: unknown): T | null {
  if (typeof value !== "string" || !value) return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function asChannelType(value: unknown): ChannelType {
  return (CHANNEL_TYPES as readonly string[]).includes(String(value))
    ? (value as ChannelType)
    : "webhook";
}

function toItem(
  row: Omit<ItemRow, "userId" | "dedupeKey" | "problemKey" | "resolved">,
): AlertItem {
  return {
    id: Number(row.id),
    source: row.source,
    category: row.category,
    severity: isSeverity(row.severity) ? row.severity : "info",
    title: row.title,
    body: row.body ?? null,
    link: parseJson<AlertLink>(row.link),
    context: parseJson<Record<string, unknown>>(row.context),
    deliveries: parseJson<DeliveryResult[]>(row.deliveries),
    readAt: row.readAt ?? null,
    createdAt: String(row.createdAt),
    muted: !!row.muted,
  };
}

function toRule(row: RuleRow): AlertRule {
  const channelIds = parseJson<unknown[]>(row.channelIds) ?? [];
  return {
    id: Number(row.id),
    name: row.name,
    match: row.pattern,
    minSeverity: isSeverity(row.minSeverity) ? row.minSeverity : "warning",
    channelIds: channelIds.map(Number).filter(Number.isInteger),
    enabled: !!row.enabled,
    repeatMinutes: Number(row.repeatMinutes) || 0,
    repeatCount: Number(row.repeatCount) || 0,
    escalateChannelId:
      row.escalateChannelId == null ? null : Number(row.escalateChannelId),
  };
}

export async function createAlertsRepository(
  db: FeatureDatabase,
  secrets: Sealer,
) {
  const channels = db.define<ChannelRow>(channelsDef);
  const items = db.define<ItemRow>(itemsDef);
  const rules = db.define<RuleRow>(rulesDef);
  const dismissed = db.define<DismissedRow>(dismissedDef);
  const held = db.define<{ id: number; userId: string }>(heldDef);
  const followups = db.define<{ id: number; userId: string }>(followupsDef);
  const maintenance = db.define<{ id: number; userId: string }>(maintenanceDef);

  /** Inserts one row and returns its id. MySQL has no RETURNING. */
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

  /** Null when the config was never sealed here, i.e. still waiting on its upgrade. */
  async function openConfig(
    stored: string | null,
  ): Promise<Record<string, unknown> | null> {
    if (!stored) return null;
    const plain = await secrets.unseal(stored);
    return plain ? parseJson<Record<string, unknown>>(plain) : null;
  }

  async function summarize(row: ChannelRow): Promise<ChannelSummary> {
    return {
      id: Number(row.id),
      name: row.name,
      type: asChannelType(row.type),
      enabled: !!row.enabled,
      createdAt: String(row.createdAt),
      usable: (await openConfig(row.config)) !== null,
      quiet: parseJson<WeeklyWindow>(row.quiet),
      summary: parseJson<SummarySettings>(row.summary),
    };
  }

  async function deliverable(row: ChannelRow): Promise<DeliverableChannel> {
    return {
      id: Number(row.id),
      name: row.name,
      type: asChannelType(row.type),
      enabled: !!row.enabled,
      config: await openConfig(row.config),
      quiet: parseJson<WeeklyWindow>(row.quiet),
      summary: parseJson<SummarySettings>(row.summary),
      lastSummaryAt: row.lastSummaryAt ?? null,
      createdAt: String(row.createdAt),
    };
  }

  async function channelRows(userId: string): Promise<ChannelRow[]> {
    const drizzle = db.client();
    return drizzle
      .select()
      .from(channels)
      .where(eq(channels.userId, userId))
      .orderBy(channels.id);
  }

  async function findChannelRow(
    userId: string,
    id: number,
  ): Promise<ChannelRow | null> {
    const drizzle = db.client();
    const [row] = await drizzle
      .select()
      .from(channels)
      .where(and(eq(channels.id, id), eq(channels.userId, userId)));
    return row ?? null;
  }

  const repository = {
    async listChannels(userId: string): Promise<ChannelSummary[]> {
      return Promise.all((await channelRows(userId)).map(summarize));
    },

    async getChannel(
      userId: string,
      id: number,
    ): Promise<ChannelDetail | null> {
      const row = await findChannelRow(userId, id);
      if (!row) return null;
      const config = await openConfig(row.config);
      return {
        ...(await summarize(row)),
        config: config ?? {},
      };
    },

    async deliverableChannels(userId: string): Promise<DeliverableChannel[]> {
      return Promise.all((await channelRows(userId)).map(deliverable));
    },

    /** Every user's channels of one type. */
    async channelsOfType(
      type: ChannelType,
    ): Promise<Array<DeliverableChannel & { userId: string }>> {
      const drizzle = db.client();
      const rows: ChannelRow[] = await drizzle
        .select()
        .from(channels)
        .where(eq(channels.type, type));
      return Promise.all(
        rows.map(async (row) => ({
          ...(await deliverable(row)),
          userId: row.userId,
        })),
      );
    },

    async createChannel(
      userId: string,
      input: {
        name: string;
        type: ChannelType;
        config: Record<string, unknown>;
        enabled?: boolean;
        quiet?: WeeklyWindow | null;
        summary?: SummarySettings | null;
      },
    ): Promise<number> {
      const now = new Date().toISOString();
      const id = await insertId(channels, {
        userId,
        name: input.name,
        type: input.type,
        config: await secrets.seal(JSON.stringify(input.config)),
        enabled: input.enabled !== false,
        createdAt: now,
        updatedAt: now,
        quiet: input.quiet ? JSON.stringify(input.quiet) : null,
        summary: input.summary ? JSON.stringify(input.summary) : null,
        lastSummaryAt: input.summary ? now : null,
      });
      await db.persist();
      return id;
    },

    async updateChannel(
      userId: string,
      id: number,
      patch: {
        name?: string;
        type?: ChannelType;
        config?: Record<string, unknown>;
        enabled?: boolean;
        quiet?: WeeklyWindow | null;
        summary?: SummarySettings | null;
      },
    ): Promise<boolean> {
      const row = await findChannelRow(userId, id);
      if (!row) return false;
      const values: Record<string, unknown> = {
        updatedAt: new Date().toISOString(),
      };
      if (patch.name !== undefined) values.name = patch.name;
      if (patch.type !== undefined) values.type = patch.type;
      if (patch.enabled !== undefined) values.enabled = patch.enabled;
      if (patch.config !== undefined) {
        values.config = await secrets.seal(JSON.stringify(patch.config));
      }
      if (patch.quiet !== undefined) {
        values.quiet = patch.quiet ? JSON.stringify(patch.quiet) : null;
      }
      if (patch.summary !== undefined) {
        values.summary = patch.summary ? JSON.stringify(patch.summary) : null;
        // A summary just turned on starts counting from now.
        if (patch.summary && !row.summary)
          values.lastSummaryAt = values.updatedAt;
      }
      const drizzle = db.client();
      await drizzle
        .update(channels)
        .set(values)
        .where(and(eq(channels.id, id), eq(channels.userId, userId)));
      await db.persist();
      return true;
    },

    async deleteChannel(userId: string, id: number): Promise<boolean> {
      if (!(await findChannelRow(userId, id))) return false;
      const drizzle = db.client();
      await drizzle
        .delete(channels)
        .where(and(eq(channels.id, id), eq(channels.userId, userId)));
      // Rules keep working with the channels they still name.
      for (const rule of await repository.listRules(userId)) {
        const escalates = rule.escalateChannelId === id;
        if (!rule.channelIds.includes(id) && !escalates) continue;
        await drizzle
          .update(rules)
          .set({
            channelIds: JSON.stringify(
              rule.channelIds.filter((channelId) => channelId !== id),
            ),
            ...(escalates ? { escalateChannelId: null } : {}),
          })
          .where(eq(rules.id, rule.id));
      }
      await db.persist();
      return true;
    },

    async insertItem(item: NewItem): Promise<AlertItem> {
      const createdAt = item.createdAt ?? new Date().toISOString();
      const id = await insertId(items, {
        userId: item.userId,
        source: item.source,
        category: item.category,
        severity: item.severity,
        title: item.title,
        body: item.body ?? null,
        link: item.link ? JSON.stringify(item.link) : null,
        context: item.context ? JSON.stringify(item.context) : null,
        dedupeKey: item.dedupeKey ?? null,
        createdAt,
        muted: !!item.muted,
        problemKey: item.problemKey ?? null,
        resolved: !!item.resolved,
      });
      await db.persist({ lazy: true });
      return toItem({
        id,
        ...item,
        body: item.body ?? null,
        link: item.link ? JSON.stringify(item.link) : null,
        context: item.context ? JSON.stringify(item.context) : null,
        deliveries: null,
        readAt: null,
        createdAt,
        muted: !!item.muted,
      });
    },

    async setDeliveries(id: number, results: DeliveryResult[]): Promise<void> {
      const drizzle = db.client();
      await drizzle
        .update(items)
        .set({ deliveries: JSON.stringify(results) })
        .where(eq(items.id, id));
      await db.persist({ lazy: true });
    },

    async hasUnreadWithKey(
      userId: string,
      key: string,
      // A muted one was never heard, so it only stands in for another muted one.
      includeMuted = false,
    ): Promise<boolean> {
      const drizzle = db.client();
      const rows = await drizzle
        .select({ id: items.id })
        .from(items)
        .where(
          and(
            eq(items.userId, userId),
            eq(items.dedupeKey, key),
            isNull(items.readAt),
            includeMuted ? undefined : eq(items.muted, false),
          ),
        )
        .limit(1);
      return rows.length > 0;
    },

    async hasItemWithKey(userId: string, key: string): Promise<boolean> {
      const drizzle = db.client();
      const rows = await drizzle
        .select({ id: items.id })
        .from(items)
        .where(and(eq(items.userId, userId), eq(items.dedupeKey, key)))
        .limit(1);
      return rows.length > 0;
    },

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
      await db.persist({ lazy: true });
    },

    /** Marks the problem over for whoever has an alert about it. */
    async resolveEverywhere(key: string): Promise<void> {
      const drizzle = db.client();
      await drizzle
        .update(items)
        .set({ resolved: true, dedupeKey: null })
        .where(and(eq(items.problemKey, key), eq(items.resolved, false)));
      await db.persist({ lazy: true });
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
      await db.persist();
    },

    async listItems(
      userId: string,
      filter: ItemFilter = {},
    ): Promise<AlertItem[]> {
      const conditions = [eq(items.userId, userId)];
      if (filter.unread) conditions.push(isNull(items.readAt));
      if (filter.source) conditions.push(eq(items.source, filter.source));
      if (filter.severity) conditions.push(eq(items.severity, filter.severity));
      if (filter.beforeId) conditions.push(lt(items.id, filter.beforeId));
      const drizzle = db.client();
      const rows = await drizzle
        .select()
        .from(items)
        .where(and(...conditions))
        .orderBy(desc(items.id))
        .limit(Math.min(Math.max(filter.limit ?? 50, 1), 200));
      return rows.map(toItem);
    },

    async getItem(userId: string, id: number): Promise<AlertItem | null> {
      const drizzle = db.client();
      const [row] = await drizzle
        .select()
        .from(items)
        .where(and(eq(items.id, id), eq(items.userId, userId)));
      return row ? toItem(row) : null;
    },

    async unreadCount(userId: string): Promise<number> {
      const drizzle = db.client();
      const [row] = await drizzle
        .select({ count: sql<number>`count(*)` })
        .from(items)
        .where(
          and(
            eq(items.userId, userId),
            isNull(items.readAt),
            eq(items.muted, false),
          ),
        );
      return Number(row?.count ?? 0);
    },

    async setRead(
      userId: string,
      ids: number[] | "all",
      read: boolean,
    ): Promise<void> {
      const conditions = [eq(items.userId, userId)];
      if (ids !== "all") {
        if (ids.length === 0) return;
        conditions.push(inArray(items.id, ids));
      }
      conditions.push(read ? isNull(items.readAt) : isNotNull(items.readAt));
      const drizzle = db.client();
      await drizzle
        .update(items)
        .set({ readAt: read ? new Date().toISOString() : null })
        .where(and(...conditions));
      await db.persist();
    },

    async deleteItem(userId: string, id: number): Promise<AlertItem | null> {
      const item = await repository.getItem(userId, id);
      if (!item) return null;
      const drizzle = db.client();
      await drizzle
        .delete(items)
        .where(and(eq(items.id, id), eq(items.userId, userId)));
      await db.persist();
      return item;
    },

    /** Deletes the user's read alerts, or every alert. Returns what went. */
    async clearItems(userId: string, onlyRead: boolean): Promise<AlertItem[]> {
      const conditions = [eq(items.userId, userId)];
      if (onlyRead) conditions.push(isNotNull(items.readAt));
      const drizzle = db.client();
      const rows = await drizzle
        .select()
        .from(items)
        .where(and(...conditions));
      if (rows.length === 0) return [];
      await drizzle.delete(items).where(and(...conditions));
      await db.persist();
      return rows.map(toItem);
    },

    async pruneItems(olderThan: string): Promise<void> {
      const drizzle = db.client();
      await drizzle.delete(items).where(lt(items.createdAt, olderThan));
      await db.persist({ lazy: true });
    },

    /** Every source and category the user has alerts from, for the rule editor. */
    async listCategories(
      userId: string,
    ): Promise<Array<{ source: string; category: string }>> {
      const drizzle = db.client();
      const rows = await drizzle
        .selectDistinct({ source: items.source, category: items.category })
        .from(items)
        .where(eq(items.userId, userId));
      return rows
        .map((row) => ({ source: row.source, category: row.category }))
        .sort((a, b) => a.category.localeCompare(b.category));
    },

    async listRules(userId: string): Promise<AlertRule[]> {
      const drizzle = db.client();
      const rows = await drizzle
        .select()
        .from(rules)
        .where(eq(rules.userId, userId))
        .orderBy(rules.id);
      return rows.map(toRule);
    },

    async createRule(
      userId: string,
      input: Omit<AlertRule, "id">,
    ): Promise<number> {
      const id = await insertId(rules, {
        userId,
        name: input.name,
        pattern: input.match,
        minSeverity: input.minSeverity,
        channelIds: JSON.stringify(input.channelIds),
        enabled: input.enabled,
        createdAt: new Date().toISOString(),
        repeatMinutes: input.repeatMinutes,
        repeatCount: input.repeatCount,
        escalateChannelId: input.escalateChannelId,
      });
      await db.persist();
      return id;
    },

    async updateRule(
      userId: string,
      id: number,
      input: Omit<AlertRule, "id">,
    ): Promise<boolean> {
      const drizzle = db.client();
      const [row] = await drizzle
        .select({ id: rules.id })
        .from(rules)
        .where(and(eq(rules.id, id), eq(rules.userId, userId)));
      if (!row) return false;
      await drizzle
        .update(rules)
        .set({
          name: input.name,
          pattern: input.match,
          minSeverity: input.minSeverity,
          channelIds: JSON.stringify(input.channelIds),
          enabled: input.enabled,
          repeatMinutes: input.repeatMinutes,
          repeatCount: input.repeatCount,
          escalateChannelId: input.escalateChannelId,
        })
        .where(and(eq(rules.id, id), eq(rules.userId, userId)));
      await db.persist();
      return true;
    },

    async deleteRule(userId: string, id: number): Promise<boolean> {
      const drizzle = db.client();
      const [row] = await drizzle
        .select({ id: rules.id })
        .from(rules)
        .where(and(eq(rules.id, id), eq(rules.userId, userId)));
      if (!row) return false;
      await drizzle
        .delete(rules)
        .where(and(eq(rules.id, id), eq(rules.userId, userId)));
      await db.persist();
      return true;
    },

    async dismissedIds(userId: string): Promise<Set<string>> {
      const drizzle = db.client();
      const rows = await drizzle
        .select({ alertId: dismissed.alertId })
        .from(dismissed)
        .where(eq(dismissed.userId, userId));
      return new Set(rows.map((row) => String(row.alertId)));
    },

    async dismiss(userId: string, alertId: string): Promise<void> {
      if ((await repository.dismissedIds(userId)).has(alertId)) return;
      const drizzle = db.client();
      await drizzle.insert(dismissed).values({
        userId,
        alertId,
        dismissedAt: new Date().toISOString(),
      });
      await db.persist();
    },

    /** A user's data was wiped: nothing of theirs stays. */
    async wipeUser(userId: string): Promise<void> {
      const drizzle = db.client();
      for (const table of [
        items,
        rules,
        channels,
        dismissed,
        held,
        followups,
        maintenance,
      ]) {
        await drizzle.delete(table).where(eq(table.userId, userId));
      }
      await db.persist();
    },
  };
  return repository;
}
