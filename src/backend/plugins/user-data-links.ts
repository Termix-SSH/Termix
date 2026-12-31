/**
 * Rows in feature tables name hosts and other rows by number. Those numbers
 * belong to the server that wrote the file, so an import rewrites them. One
 * that cannot be rewritten is dropped, never guessed.
 */

import { mapLayoutItemIds } from "../features/homepage/layout-item-ids.js";

/** An id in the file to the id it has here. */
export type IdMap = Map<unknown, unknown>;

export interface ImportedIds {
  hosts: IdMap;
  hostSyncIds: IdMap;
  credentials: IdMap;
  /** By physical table name. */
  rows: Map<string, IdMap>;
}

const HOSTS = "hosts";
const CREDENTIALS = "credentials";

/** Plain number columns that name a row, and the table it is in. */
const ID_COLUMNS: Record<string, Record<string, string>> = {
  p_alerts_maintenance: { host_id: HOSTS },
  p_alerts_rules: { escalate_channel_id: "p_alerts_channels" },
  p_docker_git_stacks: { credential_id: CREDENTIALS },
  p_homepage_homepage_items: { folder_id: "p_homepage_homepage_items" },
  p_snippets_schedules: { snippet_id: "p_snippets_snippets" },
  p_snippets_versions: { snippet_id: "p_snippets_snippets" },
  p_tunnels_gateways: { private_host_id: HOSTS, public_host_id: HOSTS },
};

export function idColumns(table: string): Record<string, string> {
  return ID_COLUMNS[table] ?? {};
}

export function idsFor(target: string, ids: ImportedIds): IdMap {
  if (target === HOSTS) return ids.hosts;
  if (target === CREDENTIALS) return ids.credentials;
  return ids.rows.get(target) ?? new Map<unknown, unknown>();
}

type Json = Record<string, unknown>;
type Rewrite = (value: unknown, ids: ImportedIds) => unknown | Promise<unknown>;

const isObject = (value: unknown): value is Json =>
  !!value && typeof value === "object" && !Array.isArray(value);

function idList(value: unknown, map: IdMap): unknown {
  return Array.isArray(value)
    ? value.map((id) => map.get(id)).filter((id) => id !== undefined)
    : value;
}

/** A saved tunnel names its source host by number and by sync id. */
function tunnelList(value: unknown, ids: ImportedIds): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((entry) => {
    if (!isObject(entry)) return entry;
    const out = { ...entry };
    if (out.sourceHostId !== undefined) {
      out.sourceHostId = ids.hosts.get(out.sourceHostId);
    }
    if (out.sourceHostSyncId !== undefined) {
      out.sourceHostSyncId = ids.hostSyncIds.get(out.sourceHostSyncId);
    }
    return out;
  });
}

/** Homepage widgets hold one host or a list of them. */
function widgetConfig(value: unknown, ids: ImportedIds): unknown {
  if (!isObject(value)) return value;
  const out = { ...value };
  if (out.hostId) out.hostId = ids.hosts.get(out.hostId) ?? 0;
  if (out.hostIds !== undefined) out.hostIds = idList(out.hostIds, ids.hosts);
  return out;
}

function workspacePayload(value: unknown, ids: ImportedIds): unknown {
  if (!isObject(value) || !Array.isArray(value.tabs)) return value;
  return {
    ...value,
    tabs: value.tabs.map((tab) =>
      isObject(tab) && typeof tab.hostSyncId === "string"
        ? {
            ...tab,
            hostSyncId: ids.hostSyncIds.get(tab.hostSyncId) ?? tab.hostSyncId,
          }
        : tab,
    ),
  };
}

/** JSON columns with ids inside them. */
const JSON_COLUMNS: Record<string, Record<string, Rewrite>> = {
  p_alerts_rules: {
    channel_ids: (value, ids) =>
      idList(value, idsFor("p_alerts_channels", ids)),
  },
  p_homepage_homepage_items: { config: widgetConfig },
  p_saved_workspaces_workspaces: { payload: workspacePayload },
  p_tunnels_gateways: {
    source_host_ids: (value, ids) => idList(value, ids.hosts),
  },
  p_tunnels_presets: { config: tunnelList },
  p_tunnels_ssh: { connections: tunnelList },
};

async function rewriteLayout(text: string, ids: ImportedIds): Promise<string> {
  const items = idsFor("p_homepage_homepage_items", ids);
  return mapLayoutItemIds(text, async (id) => {
    const ours = items.get(id);
    return typeof ours === "string" || typeof ours === "number" ? ours : null;
  });
}

/** The row's JSON columns with the ids of this server. */
export async function rewriteJsonColumns(
  table: string,
  row: Json,
  ids: ImportedIds,
): Promise<Json> {
  const out = { ...row };
  if (
    table === "p_homepage_homepage_layouts" &&
    typeof out.layout === "string"
  ) {
    out.layout = await rewriteLayout(out.layout, ids);
  }
  for (const [column, rewrite] of Object.entries(JSON_COLUMNS[table] ?? {})) {
    const text = out[column];
    if (typeof text !== "string" || !text) continue;
    try {
      out[column] = JSON.stringify(await rewrite(JSON.parse(text), ids));
    } catch {
      // Unreadable JSON is kept as it was.
    }
  }
  return out;
}

/** Host settings that name a row, by feature and setting key. */
export const LINKED_HOST_SETTINGS: Record<string, Record<string, string>> = {
  snippets: { startupSnippetId: "p_snippets_snippets" },
  vault: { profileId: "p_vault_profiles" },
};

/** Host settings that only mean something next to the server that wrote them. */
export const SERVER_HOST_SETTINGS: Record<string, string[]> = {
  sync: ["siteId", "remoteId"],
};
