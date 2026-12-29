/**
 * Copies what the old Workspaces plugin saved, once, at the upgrade from
 * 26.12. Its table stays as it is for people who keep the plugin.
 */

import { sql } from "drizzle-orm";
import { selectRows, tableExists } from "../../crypto/migration/raw-rows.js";
import {
  parseWorkspacePayload,
  WORKSPACE_NAME_MAX,
} from "../../../types/saved-workspaces/payload.js";
import type { FeatureContext, FeatureTable } from "../types.js";
import type { WorkspaceRow } from "./repository.js";

const DONE_KEY = "old-workspaces-copied";
const OLD_TABLE = "p_workspaces_workspaces";

interface OldRow {
  user_id: string;
  name: string;
  payload: string;
  sync_id: string | null;
  created_at: string;
  updated_at: string;
}

/** Runs on every start until it got through once. */
export async function copyOldWorkspaces(
  ctx: FeatureContext,
  table: FeatureTable<WorkspaceRow>,
): Promise<void> {
  if (await ctx.kv.get(DONE_KEY)) return;
  let copied = 0;
  if (await tableExists(OLD_TABLE)) {
    // The plugin also kept each user's last session there.
    const old = await selectRows<OldRow>(
      sql`SELECT user_id, name, payload, sync_id, created_at, updated_at FROM ${sql.identifier(OLD_TABLE)} WHERE kind = 'manual' ORDER BY id`,
    );
    const db = ctx.db.client();
    const saved = await db
      .select({ syncId: table.syncId, userId: table.userId })
      .from(table);
    const known = new Set(saved.map((row) => row.syncId));
    const places = new Map<string, number>();
    for (const row of old) {
      const payload = parseWorkspacePayload(row.payload);
      const name = row.name.trim().slice(0, WORKSPACE_NAME_MAX).trim();
      if (!payload || !name || (row.sync_id && known.has(row.sync_id))) {
        continue;
      }
      const sortOrder = places.get(row.user_id) ?? 0;
      places.set(row.user_id, sortOrder + 1);
      await db.insert(table).values({
        userId: row.user_id,
        name,
        payload: JSON.stringify(payload),
        sortOrder,
        // The same id on a server and its desktop, so they don't double up.
        syncId: row.sync_id ?? `old-workspace-${row.user_id}-${copied}`,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      });
      copied++;
    }
  }
  await ctx.kv.set(DONE_KEY, true);
  if (copied > 0) {
    ctx.log.info(`Copied ${copied} workspace(s) from the Workspaces plugin`);
  }
}
