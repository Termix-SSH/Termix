import { desc, eq, inArray } from "drizzle-orm";
import type {
  PluginActivityEntry,
  PluginActivityProvider,
  PluginRecordActivityResult,
} from "../../plugins/sdk/backend.js";
import { insertId } from "../shared/insert-id.js";
import type { FeatureDatabase, FeatureTable } from "../types.js";

export interface ActivityRow {
  id: number;
  userId: string;
  type: string;
  hostId: number;
  hostName: string | null;
  timestamp: string;
}

// A reload opens every tab again, which is not new activity.
const RATE_LIMIT_MS = 5 * 60_000;
const KEEP_PER_USER = 100;
const MAX_LIST = 200;

/** Only the shape is checked: each tab names the types it reopens. */
function isActivityType(type: unknown): type is string {
  return typeof type === "string" && /^[a-z][a-z0-9_]{0,31}$/.test(type);
}

/**
 * The recent activity store. Core checks that the user may reach the host
 * before it calls record, so this only validates, rate limits and stores.
 */
export function createActivityProvider(
  db: FeatureDatabase,
  table: FeatureTable<ActivityRow>,
  onError: (message: string, error: unknown) => void,
): PluginActivityProvider {
  const lastLogged = new Map<string, number>();

  return {
    record: async (
      userId,
      { type, hostId, hostName },
    ): Promise<PluginRecordActivityResult> => {
      if (!isActivityType(type)) return { status: "invalid_type" };

      const key = `${userId}:${hostId}:${type}`;
      const now = Date.now();
      const last = lastLogged.get(key);
      if (last && now - last < RATE_LIMIT_MS) return { status: "rate_limited" };
      lastLogged.set(key, now);
      if (lastLogged.size > 10000) {
        for (const [k, at] of lastLogged) {
          if (now - at > RATE_LIMIT_MS * 2) lastLogged.delete(k);
        }
      }

      const drizzle = db.client();
      const id = await insertId(db, table, { userId, type, hostId, hostName });

      // Best effort: a failed trim must not fail the log itself.
      try {
        const all = await drizzle
          .select({ id: table.id })
          .from(table)
          .where(eq(table.userId, userId))
          .orderBy(desc(table.timestamp), desc(table.id));
        const stale = all.slice(KEEP_PER_USER).map((row) => row.id);
        if (stale.length > 0) {
          await drizzle.delete(table).where(inArray(table.id, stale));
        }
      } catch (error) {
        onError("Failed to trim recent activity", error);
      }

      return { status: "logged", id };
    },

    list: async (userId, limit): Promise<PluginActivityEntry[]> => {
      const drizzle = db.client();
      const rows = await drizzle
        .select()
        .from(table)
        .where(eq(table.userId, userId))
        .orderBy(desc(table.timestamp), desc(table.id))
        .limit(Math.min(MAX_LIST, Math.max(1, limit)));
      return rows as PluginActivityEntry[];
    },

    deleteByUserId: async (userId) => {
      for (const key of lastLogged.keys())
        if (key.startsWith(`${userId}:`)) lastLogged.delete(key);
      const drizzle = db.client();
      await drizzle.delete(table).where(eq(table.userId, userId));
    },

    deleteByHostIds: async (hostIds) => {
      if (hostIds.length === 0) return;
      const drizzle = db.client();
      await drizzle.delete(table).where(inArray(table.hostId, hostIds));
    },
  };
}
