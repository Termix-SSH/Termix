import { and, eq } from "drizzle-orm";
import type { PluginSecrets } from "../../plugins/sdk/backend.js";
import {
  CHANNEL_TYPES,
  type AlertRule,
  type ChannelDetail,
  type ChannelSummary,
  type ChannelType,
  type SummarySettings,
  type WeeklyWindow,
} from "../../../types/alerts/types.js";
import { insertId } from "../shared/insert-id.js";
import type { FeatureDatabase } from "../types.js";
import { parseJson, type ChannelRow, type RuleRow } from "./repository-rows.js";
import { channels as channelsDef, rules as rulesDef } from "./tables.js";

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

export type Sealer = Pick<PluginSecrets, "seal" | "unseal">;

function asChannelType(value: unknown): ChannelType {
  return (CHANNEL_TYPES as readonly string[]).includes(String(value))
    ? (value as ChannelType)
    : "webhook";
}

/** Where alerts can be sent. Configs are sealed. */
export function channelRepository(
  db: FeatureDatabase,
  secrets: Sealer,
  listRules: (userId: string) => Promise<AlertRule[]>,
) {
  const channels = db.define<ChannelRow>(channelsDef);
  const rules = db.define<RuleRow>(rulesDef);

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

  return {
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
      const id = await insertId(db, channels, {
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
      return true;
    },

    async deleteChannel(userId: string, id: number): Promise<boolean> {
      if (!(await findChannelRow(userId, id))) return false;
      const drizzle = db.client();
      await drizzle
        .delete(channels)
        .where(and(eq(channels.id, id), eq(channels.userId, userId)));
      // Rules keep working with the channels they still name.
      for (const rule of await listRules(userId)) {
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
      return true;
    },
  };
}
