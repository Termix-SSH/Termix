/** Everything a delete is about to take away with a row. */

import { sql } from "drizzle-orm";
import type { DatabaseContext } from "../database/repositories/database-context.js";
import {
  listForeignKeys,
  selectRows,
  valuesUpTo,
  type ForeignKey,
  type RawRow,
} from "./raw-rows.js";

export interface TrashPayload {
  v: 1;
  /** The deleted row first, then what hung off it, parents before children. */
  rows: Array<{ table: string; row: RawRow }>;
  /** Rows that stay, whose reference the delete empties. */
  links: Array<{ table: string; id: unknown; column: string; to: unknown }>;
  /** Hosts that lose their login with a deleted credential. */
  logins?: Array<{ hostId: number; columns: RawRow }>;
}

export const HOSTS = "ssh_data";
export const CREDENTIALS = "ssh_credentials";
export const FOLDERS = "ssh_folders";

/**
 * Left out: history that fills up again, open tabs, links to a live session
 * and login certificates that run out within hours.
 */
const SKIPPED = new Set([
  "trash_items",
  "user_open_tabs",
  "ssh_credential_usage",
  "p_session_sharing_shares",
  "p_host_metrics_host_metrics_history",
  "p_host_metrics_host_health_history",
  "p_vault_tokens",
  "p_opkssh_tokens",
  "p_step_ca_certs",
]);

/** Past this many rows for one record a table is a log, not a setting. */
const MAX_ROWS = 2000;

/** Snapshots several rows of one table in as few queries as it takes. */
export async function snapshotRows(
  context: DatabaseContext,
  table: string,
  ids: number[],
): Promise<Map<number, TrashPayload>> {
  const keys = await listForeignKeys(context);
  const out = new Map<number, TrashPayload>();
  for (const row of await selectRows(context, table, "id", ids)) {
    out.set(Number(row.id), { v: 1, rows: [{ table, row }], links: [] });
  }

  // Which record each collected row belongs to, by table and id.
  let level = new Map<string, Map<unknown, number>>([
    [table, new Map([...out.keys()].map((id) => [id, id]))],
  ]);
  const seen = new Set<string>();
  while (level.size > 0) {
    const next = new Map<string, Map<unknown, number>>();
    for (const [target, owners] of level) {
      for (const key of keys) {
        if (key.target !== target || key.targetColumn !== "id") continue;
        if (SKIPPED.has(key.table)) continue;
        if (key.onDelete === "other") continue;
        await collect(context, key, owners, out, next, seen);
      }
    }
    level = next;
  }

  if (table === HOSTS) {
    // No foreign key: scope_id names a host only for the host scope.
    const settings = await selectRows(
      context,
      "plugin_settings",
      "scope_id",
      [...out.keys()].map(String),
      sql`${sql.identifier("scope")} = 'host'`,
    );
    for (const row of settings) {
      out
        .get(Number(row.scope_id))
        ?.rows.push({ table: "plugin_settings", row });
    }
  }
  if (table === FOLDERS) await addFolderShares(context, out);
  return out;
}

/** No foreign key here either: a share names its folder by owner and path. */
async function addFolderShares(
  context: DatabaseContext,
  out: Map<number, TrashPayload>,
): Promise<void> {
  const place = (owner: unknown, folder: unknown) =>
    JSON.stringify([owner, folder]);
  const byPlace = new Map<string, TrashPayload>();
  const owners = new Set<unknown>();
  for (const payload of out.values()) {
    const { row } = payload.rows[0];
    byPlace.set(place(row.user_id, row.name), payload);
    owners.add(row.user_id);
  }
  for (const row of await selectRows(
    context,
    "folder_access",
    "owner_user_id",
    [...owners],
  )) {
    byPlace
      .get(place(row.owner_user_id, row.folder))
      ?.rows.push({ table: "folder_access", row });
  }
}

async function collect(
  context: DatabaseContext,
  key: ForeignKey,
  owners: Map<unknown, number>,
  out: Map<number, TrashPayload>,
  next: Map<string, Map<unknown, number>>,
  seen: Set<string>,
): Promise<void> {
  const kept = await valuesUpTo(
    context,
    key.table,
    key.column,
    [...owners.keys()],
    MAX_ROWS,
  );
  for (const row of await selectRows(context, key.table, key.column, kept)) {
    const owner = owners.get(row[key.column]);
    const payload = owner === undefined ? undefined : out.get(owner);
    if (!payload) continue;
    if (key.onDelete === "null") {
      // Without an id there is nothing to find the row by later.
      if (row.id === undefined || row.id === null) continue;
      payload.links.push({
        table: key.table,
        id: row.id,
        column: key.column,
        to: row[key.column],
      });
      continue;
    }
    // Two keys to the same row, like a transfer's source and destination.
    const mark = `${key.table}:${row.id ?? JSON.stringify(row)}`;
    if (seen.has(mark)) continue;
    seen.add(mark);
    payload.rows.push({ table: key.table, row });
    if (row.id === undefined || row.id === null) continue;
    const ids = next.get(key.table) ?? new Map<unknown, number>();
    ids.set(row.id, owner!);
    next.set(key.table, ids);
  }
}
