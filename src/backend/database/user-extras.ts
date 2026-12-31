/**
 * What a user owns besides hosts, credentials and feature rows: folders,
 * smart folders, host templates, preferences, feature settings and host
 * sources. An import only fills in what the user does not have yet.
 */

import type Database from "better-sqlite3";
import {
  MAX_HOST_TEMPLATES,
  templateName,
} from "../../types/host-templates.js";
import { MAX_SMART_FOLDERS } from "../../types/smart-folders.js";
import {
  dropMissingLinks,
  encodeSetup,
  mapSetupLinks,
  type TemplateSetup,
} from "../hosts/templates/setup.js";
import type { IdMap } from "../plugins/user-data-links.js";
import { declaredFields, getSetting, setSetting } from "../plugins/settings.js";
import { activeManifests, mapKeybindingReferences } from "../sync/entities.js";
import { getErrorMessage } from "../utils/error-message.js";
import {
  createCurrentCredentialSidebarPreferenceRepository,
  createCurrentHostFolderRepository,
  createCurrentHostSidebarPreferenceRepository,
  createCurrentHostSourceRepository,
  createCurrentHostTemplateRepository,
  createCurrentPluginSettingsRepository,
  createCurrentSmartFolderRepository,
  createCurrentUiPreferenceRepository,
  createCurrentUserPreferenceRepository,
} from "./repositories/factory.js";

type Row = Record<string, unknown>;

/** Consent is given to each server, so it never comes with a file. */
const CONSENT_SETTINGS = new Set(["telemetry:shareFeatureUsage"]);

/** Values a new account has, which count as not chosen yet. */
const PREFERENCE_DEFAULTS: Row = { reopenTabsOnLogin: false };

const KEYBINDING_TABLES: Record<string, string> = {
  savedWorkspaces: "p_saved_workspaces_workspaces",
  snippets: "p_snippets_snippets",
};

const BLOB_PREFERENCES = {
  ui: createCurrentUiPreferenceRepository,
  hostSidebar: createCurrentHostSidebarPreferenceRepository,
  credentialSidebar: createCurrentCredentialSidebarPreferenceRepository,
} as const;

const TABLES = `
  CREATE TABLE ssh_folders (name TEXT, color TEXT, icon TEXT, sort_order INTEGER);
  CREATE TABLE smart_folders (name TEXT, rules TEXT);
  CREATE TABLE host_templates (name TEXT, setup TEXT);
  CREATE TABLE personal_preferences (kind TEXT, data TEXT);
  CREATE TABLE user_settings (plugin_id TEXT, key TEXT, value TEXT);
  CREATE TABLE host_sources (
    id INTEGER, type TEXT, name TEXT, config TEXT, secrets TEXT,
    auth_type TEXT, credential_id INTEGER, username TEXT, folder TEXT,
    placement TEXT, keep_in_sync INTEGER, interval_minutes INTEGER,
    on_gone TEXT, scope TEXT
  );
  CREATE TABLE host_source_links (
    source_id INTEGER, machine_id TEXT, host_id INTEGER, waiting INTEGER,
    written TEXT, gone_at TEXT
  );
`;

function insert(db: Database.Database, table: string, row: Row): void {
  const columns = Object.keys(row);
  db.prepare(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
  ).run(
    columns.map((column) => {
      const value = row[column];
      if (typeof value === "boolean") return value ? 1 : 0;
      return value ?? null;
    }),
  );
}

async function exportPreferences(
  db: Database.Database,
  userId: string,
): Promise<void> {
  const own =
    await createCurrentUserPreferenceRepository().findByUserId(userId);
  if (own) {
    const rest: Row = { ...own };
    delete rest.userId;
    delete rest.updatedAt;
    insert(db, "personal_preferences", {
      kind: "user",
      data: JSON.stringify(rest),
    });
  }
  for (const [kind, repository] of Object.entries(BLOB_PREFERENCES)) {
    const row = await repository().findByUserId(userId);
    if (row) insert(db, "personal_preferences", { kind, data: row.data });
  }
}

async function exportUserSettings(
  db: Database.Database,
  userId: string,
): Promise<void> {
  const repository = createCurrentPluginSettingsRepository();
  for (const manifest of activeManifests()) {
    if (declaredFields(manifest, "user").length === 0) continue;
    const stored = await repository.getAll(manifest.id, "user", userId);
    for (const { key, value } of stored) {
      if (value === null || CONSENT_SETTINGS.has(`${manifest.id}:${key}`)) {
        continue;
      }
      const decoded = await getSetting(manifest, "user", userId, key);
      if (decoded === undefined) continue;
      insert(db, "user_settings", {
        plugin_id: manifest.id,
        key,
        value: JSON.stringify(decoded),
      });
    }
  }
}

async function exportSources(
  db: Database.Database,
  userId: string,
): Promise<void> {
  const repository = createCurrentHostSourceRepository();
  const sources = await repository.listByUser(userId);
  for (const source of sources) {
    insert(db, "host_sources", {
      id: source.id,
      type: source.type,
      name: source.name,
      config: source.config,
      secrets: source.secrets
        ? JSON.stringify(repository.openSecrets(source))
        : null,
      auth_type: source.authType,
      credential_id: source.credentialId,
      username: source.username,
      folder: source.folder,
      placement: source.placement,
      keep_in_sync: source.keepInSync,
      interval_minutes: source.intervalMinutes,
      on_gone: source.onGone,
      scope: source.scope,
    });
  }
  for (const link of await repository.listLinks(sources.map(({ id }) => id))) {
    insert(db, "host_source_links", {
      source_id: link.sourceId,
      machine_id: link.machineId,
      host_id: link.hostId,
      waiting: link.waiting,
      written: link.written,
      gone_at: link.goneAt,
    });
  }
}

export async function writeUserExtras(
  db: Database.Database,
  userId: string,
): Promise<void> {
  db.exec(TABLES);
  const folders = await createCurrentHostFolderRepository().listFolders(userId);
  for (const folder of folders) {
    insert(db, "ssh_folders", {
      name: folder.name,
      color: folder.color,
      icon: folder.icon,
      sort_order: folder.sortOrder,
    });
  }
  for (const folder of await createCurrentSmartFolderRepository().listByUserId(
    userId,
  )) {
    insert(db, "smart_folders", { name: folder.name, rules: folder.rules });
  }
  for (const template of await createCurrentHostTemplateRepository().listByUserId(
    userId,
  )) {
    insert(db, "host_templates", {
      name: template.name,
      setup: template.setup,
    });
  }
  await exportPreferences(db, userId);
  await exportUserSettings(db, userId);
  await exportSources(db, userId);
}

/** What an import already brought in, to point the rest at. */
export interface ExtraLinks {
  hosts: IdMap;
  credentials: IdMap;
  rows: Map<string, IdMap>;
}

interface ExtrasSummary {
  imported: number;
  skipped: number;
  errors: string[];
}

/** Older exports lack these tables. */
export function readTable(db: Database.Database, table: string): Row[] {
  const exists = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table);
  return exists ? (db.prepare(`SELECT * FROM ${table}`).all() as Row[]) : [];
}

function parseObject(text: unknown): Row {
  try {
    const value: unknown = JSON.parse(String(text));
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Row)
      : {};
  } catch {
    return {};
  }
}

async function importFolders(
  db: Database.Database,
  userId: string,
  summary: ExtrasSummary,
): Promise<void> {
  const repository = createCurrentHostFolderRepository();
  const taken = new Set(
    (await repository.listFolders(userId)).map(({ name }) => name),
  );
  const order: Array<{ name: string; sortOrder: number }> = [];
  for (const row of readTable(db, "ssh_folders")) {
    const name = String(row.name ?? "");
    if (!name || taken.has(name)) {
      summary.skipped++;
      continue;
    }
    await repository.upsertMetadata(
      userId,
      name,
      row.color as string | null,
      row.icon as string | null,
    );
    if (typeof row.sort_order === "number") {
      order.push({ name, sortOrder: row.sort_order });
    }
    summary.imported++;
  }
  if (order.length > 0) await repository.reorderFolders(userId, order);
}

async function importSmartFolders(
  db: Database.Database,
  userId: string,
  summary: ExtrasSummary,
): Promise<void> {
  const repository = createCurrentSmartFolderRepository();
  const taken = new Set(
    (await repository.listByUserId(userId)).map(({ name }) => name),
  );
  for (const row of readTable(db, "smart_folders")) {
    const name = String(row.name ?? "");
    if (!name || taken.has(name) || taken.size >= MAX_SMART_FOLDERS) {
      summary.skipped++;
      continue;
    }
    await repository.create(userId, { name, rules: String(row.rules) });
    taken.add(name);
    summary.imported++;
  }
}

async function importTemplates(
  db: Database.Database,
  userId: string,
  links: ExtraLinks,
  summary: ExtrasSummary,
): Promise<void> {
  const repository = createCurrentHostTemplateRepository();
  const taken = new Set(
    (await repository.listByUserId(userId)).map(({ name }) => name),
  );
  for (const row of readTable(db, "host_templates")) {
    const name = templateName(row.name);
    if (!name || taken.has(name) || taken.size >= MAX_HOST_TEMPLATES) {
      summary.skipped++;
      continue;
    }
    const linked = await mapSetupLinks(
      parseObject(row.setup) as TemplateSetup,
      async (target, id) =>
        (target === "hosts" ? links.hosts : links.credentials).get(id) ?? null,
    );
    const setup = encodeSetup(dropMissingLinks(linked).setup);
    if (!setup) {
      summary.skipped++;
      continue;
    }
    await repository.create(userId, { name, setup });
    taken.add(name);
    summary.imported++;
  }
}

async function importUserPreference(
  userId: string,
  incoming: Row,
  links: ExtraLinks,
): Promise<void> {
  const repository = createCurrentUserPreferenceRepository();
  const own: Row = { ...(await repository.findByUserId(userId)) };
  const relinked = await mapKeybindingReferences(incoming, async (type, id) => {
    const rows = links.rows.get(KEYBINDING_TABLES[type]);
    return String(rows?.get(Number(id)) ?? "");
  });
  const update = Object.fromEntries(
    Object.entries(relinked).filter(
      ([key, value]) =>
        value !== null &&
        key !== "userId" &&
        key !== "updatedAt" &&
        (own[key] === undefined ||
          own[key] === null ||
          own[key] === PREFERENCE_DEFAULTS[key]),
    ),
  );
  if (Object.keys(update).length === 0) return;
  await repository.upsert(userId, {
    ...update,
    updatedAt: new Date().toISOString(),
  });
}

/** Host Overview cards of one host are kept by its number. */
function relinkOverview(data: Row, hosts: IdMap): Row {
  const overview = data.overview as { hosts?: Row } | undefined;
  if (!overview?.hosts) return data;
  const own: Row = {};
  for (const [id, layout] of Object.entries(overview.hosts)) {
    const ours = hosts.get(Number(id));
    if (ours !== undefined) own[String(ours)] = layout;
  }
  return { ...data, overview: { ...overview, hosts: own } };
}

async function importPreferences(
  db: Database.Database,
  userId: string,
  links: ExtraLinks,
): Promise<void> {
  for (const row of readTable(db, "personal_preferences")) {
    const incoming = parseObject(row.data);
    if (row.kind === "user") {
      await importUserPreference(userId, incoming, links);
      continue;
    }
    const factory = BLOB_PREFERENCES[row.kind as keyof typeof BLOB_PREFERENCES];
    if (!factory) continue;
    const repository = factory();
    const own = await repository.findByUserId(userId);
    const merged = {
      ...(row.kind === "ui" ? relinkOverview(incoming, links.hosts) : incoming),
      ...(own ? parseObject(own.data) : {}),
    };
    await repository.upsert(userId, JSON.stringify(merged));
  }
}

async function importUserSettings(
  db: Database.Database,
  userId: string,
  summary: ExtrasSummary,
): Promise<void> {
  const manifests = new Map(
    activeManifests().map((manifest) => [manifest.id, manifest]),
  );
  const repository = createCurrentPluginSettingsRepository();
  for (const row of readTable(db, "user_settings")) {
    const manifest = manifests.get(String(row.plugin_id));
    const key = String(row.key);
    if (!manifest || CONSENT_SETTINGS.has(`${manifest.id}:${key}`)) continue;
    if (await repository.get(manifest.id, "user", userId, key)) {
      summary.skipped++;
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(String(row.value));
    } catch {
      continue;
    }
    const error = await setSetting(manifest, "user", userId, key, value);
    if (error) summary.errors.push(`Setting ${manifest.id}.${key}: ${error}`);
    else summary.imported++;
  }
}

/** A link remembers where sync put the host, which may be under another. */
function relinkWritten(text: unknown, hosts: IdMap): string | null {
  if (typeof text !== "string") return null;
  const written = parseObject(text);
  const place = typeof written.place === "string" ? written.place : "";
  if (place.startsWith("host:")) {
    const parent = hosts.get(Number(place.slice(5)));
    if (parent === undefined) delete written.place;
    else written.place = `host:${String(parent)}`;
  }
  return JSON.stringify(written);
}

async function importSources(
  db: Database.Database,
  userId: string,
  links: ExtraLinks,
  summary: ExtrasSummary,
): Promise<void> {
  const repository = createCurrentHostSourceRepository();
  const taken = new Set(
    (await repository.listByUser(userId)).map(
      ({ type, name }) => `${type}\n${name}`,
    ),
  );
  const machines = readTable(db, "host_source_links");
  for (const row of readTable(db, "host_sources")) {
    if (taken.has(`${row.type}\n${row.name}`)) {
      summary.skipped++;
      continue;
    }
    try {
      const created = await repository.create({
        userId,
        type: String(row.type),
        name: String(row.name),
        config: String(row.config),
        secrets: row.secrets as string | null,
        authType: String(row.auth_type),
        credentialId:
          (links.credentials.get(row.credential_id) as number | undefined) ??
          null,
        username: row.username as string | null,
        folder: row.folder as string | null,
        placement: row.placement as "folder",
        keepInSync: Boolean(row.keep_in_sync),
        intervalMinutes: Number(row.interval_minutes),
        onGone: row.on_gone as "keep",
        scope: row.scope as string | null,
      });
      for (const link of machines) {
        const hostId = links.hosts.get(link.host_id) as number | undefined;
        if (link.source_id !== row.id || hostId === undefined) continue;
        await repository.saveLink(created.id, String(link.machine_id), {
          hostId,
          waiting: Boolean(link.waiting),
          written: relinkWritten(link.written, links.hosts),
          goneAt: link.gone_at as string | null,
        });
      }
      summary.imported++;
    } catch (error) {
      summary.errors.push(
        `Host source ${String(row.name)}: ${getErrorMessage(error)}`,
      );
    }
  }
}

export async function importUserExtras(
  db: Database.Database,
  userId: string,
  links: ExtraLinks,
): Promise<ExtrasSummary> {
  const summary: ExtrasSummary = { imported: 0, skipped: 0, errors: [] };
  await importFolders(db, userId, summary);
  await importSmartFolders(db, userId, summary);
  await importTemplates(db, userId, links, summary);
  await importPreferences(db, userId, links);
  await importUserSettings(db, userId, summary);
  await importSources(db, userId, links, summary);
  return summary;
}
