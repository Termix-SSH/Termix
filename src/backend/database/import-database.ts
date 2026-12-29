import type Database from "better-sqlite3";
import { storedCustomFields } from "../../types/custom-fields.js";
import {
  applyDefaultsAfterHostWrites,
  applyHostDefaultsToWrite,
} from "../hosts/defaults/index.js";
import { recompute } from "../hosts/defaults/recompute.js";
import { importHostDefaults } from "../hosts/defaults/user-export.js";
import { applyPluginHostImportSettings } from "../hosts/host-plugin-settings.js";
import { remapImportedJumpHosts } from "../hosts/import/host-import-order.js";
import {
  keepUsableProtocolCredentials,
  readProtocolAuthPayload,
  writeProtocolAuth,
} from "../hosts/protocol-auth/protocol-auth.js";
import { sshOptionsForWrite } from "../hosts/ssh-options.js";
import { pluginEvents, TOPICS } from "../plugins/events.js";
import { importUserPluginRows } from "../plugins/user-data.js";
import { getErrorMessage } from "../utils/error-message.js";
import { isImportableSetting, type SettingData } from "./export-settings.js";
import {
  createCurrentCredentialRepository,
  createCurrentHostRepository,
  createCurrentSettingsRepository,
} from "./repositories/factory.js";

type Row = Record<string, unknown>;

/** Ids in the file belong to the server that wrote it. File id to our id. */
type IdMap = Map<unknown, number>;

interface ImportSummary {
  sshHostsImported: number;
  sshCredentialsImported: number;
  pluginItemsImported: number;
  credentialUsageImported: number;
  settingsImported: number;
  skippedItems: number;
  errors: string[];
}

/** Older exports lack some tables. */
function readTable(importDb: Database.Database, table: string): Row[] {
  const exists = importDb
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table);
  return exists
    ? (importDb.prepare(`SELECT * FROM ${table}`).all() as Row[])
    : [];
}

function byHostId(rows: Row[]): Map<unknown, Row[]> {
  const byHost = new Map<unknown, Row[]>();
  for (const row of rows) {
    const own = byHost.get(row.host_id);
    if (own) own.push(row);
    else byHost.set(row.host_id, [row]);
  }
  return byHost;
}

/**
 * Status check columns from an export row. Exports from before 2.9.0 only
 * have stats_config, which carried them.
 */
function legacyStatusCheck(row: Record<string, unknown>): {
  statusCheckEnabled: boolean;
  statusCheckInterval: number | null;
} {
  if (row.status_check_enabled !== undefined) {
    return {
      statusCheckEnabled: Boolean(row.status_check_enabled),
      statusCheckInterval:
        typeof row.status_check_interval === "number"
          ? row.status_check_interval
          : null,
    };
  }
  let legacy: Record<string, unknown> = {};
  try {
    legacy =
      typeof row.stats_config === "string" && row.stats_config
        ? JSON.parse(row.stats_config)
        : {};
  } catch {
    legacy = {};
  }
  const seconds = Number(legacy.statusCheckInterval);
  return {
    statusCheckEnabled:
      legacy.statusCheckEnabled !== false && legacy.disableTcpPing !== true,
    statusCheckInterval:
      legacy.useGlobalStatusInterval === false &&
      Number.isInteger(seconds) &&
      seconds >= 5
        ? seconds
        : null,
  };
}

/** The host's plugin protocol logins, on the credentials imported with them. */
async function importHostProtocolLogins(
  rows: Row[],
  hostId: number,
  userId: string,
  credentialIds: IdMap,
): Promise<void> {
  const protocolAuth: Row = {};
  for (const row of rows) {
    let fields: unknown = {};
    try {
      fields = JSON.parse(String(row.fields ?? "{}"));
    } catch {
      // Unreadable extra fields: the login itself still counts.
    }
    protocolAuth[String(row.protocol)] = {
      authType: row.auth_type,
      credentialId: credentialIds.get(row.credential_id) ?? null,
      username: row.username,
      password: row.password,
      fields,
    };
  }
  const patch = readProtocolAuthPayload({ protocolAuth });
  if (!patch) return;
  await writeProtocolAuth(
    userId,
    hostId,
    await keepUsableProtocolCredentials(patch, userId),
    { isOwner: true },
  );
}

/**
 * What an exported host carries for plugins: the plugin_settings rows a 2.9
 * export writes, plus the whole row in camelCase so a plugin's import
 * normalizer can read the columns a 2.8 export still had.
 */
function importedHostPluginSettings(host: Row, rows: Row[]): Row {
  const raw: Row = {};
  for (const [column, value] of Object.entries(host)) {
    raw[column.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())] = value;
  }
  const pluginSettings: Record<string, Row> = {};
  for (const row of rows) {
    try {
      const value = row.value === null ? null : JSON.parse(String(row.value));
      (pluginSettings[String(row.plugin_id)] ??= {})[String(row.key)] = value;
    } catch {
      // An unreadable setting keeps its default.
    }
  }
  raw.pluginSettings = pluginSettings;
  return raw;
}

async function importCredentials(
  importDb: Database.Database,
  userId: string,
  summary: ImportSummary,
): Promise<IdMap> {
  const repository = createCurrentCredentialRepository();
  const ids: IdMap = new Map();
  for (const row of readTable(importDb, "ssh_credentials")) {
    try {
      const existingId = await repository.findIdForImportIdentity(
        userId,
        row.name as string,
        row.username as string | null,
      );
      if (existingId !== null) {
        ids.set(row.id, existingId);
        summary.skippedItems++;
        continue;
      }
      const created = await repository.createEncryptedForUser(userId, {
        userId,
        name: row.name,
        description: row.description,
        folder: row.folder,
        tags: row.tags,
        authType: row.auth_type,
        username: row.username,
        password: row.password,
        key: row.key,
        privateKey: row.private_key,
        publicKey: row.public_key,
        keyPassword: row.key_password,
        keyType: row.key_type,
        detectedKeyType: row.detected_key_type,
        certPublicKey: row.cert_public_key ?? null,
        secretChangedAt: row.secret_changed_at ?? null,
        secretReminder: row.secret_reminder ?? null,
        usageCount: row.usage_count || 0,
        lastUsed: row.last_used,
        createdAt: row.created_at || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      ids.set(row.id, Number(created.id));
      summary.sshCredentialsImported++;
    } catch (error) {
      summary.errors.push(
        `SSH credential import error: ${getErrorMessage(error)}`,
      );
    }
  }
  return ids;
}

function hostFromRow(row: Row, userId: string, credentialIds: IdMap): Row {
  return {
    userId,
    connectionType: row.connection_type || "ssh",
    name: row.name,
    ip: row.ip,
    port: row.port,
    username: row.username,
    folder: row.folder,
    tags: row.tags,
    pin: Boolean(row.pin),
    sortOrder: row.sort_order ?? null,
    authType: row.auth_type,
    forceKeyboardInteractive: row.force_keyboard_interactive,
    password: row.password,
    key: row.key,
    keyPassword: row.key_password,
    keyType: row.key_type,
    sudoPassword: row.sudo_password,
    credentialId: credentialIds.get(row.credential_id) ?? null,
    overrideCredentialUsername: Boolean(row.override_credential_username),
    jumpHosts: row.jump_hosts,
    ...legacyStatusCheck(row),
    // Exports from before 2.9.0 carry these in terminal_config.
    sshOptions:
      row.ssh_options ??
      sshOptionsForWrite({ terminalConfig: row.terminal_config }) ??
      null,
    notes: row.notes,
    customFields: storedCustomFields(row.custom_fields),
    careful: Boolean(row.careful),
    color: row.color ?? null,
    icon: row.icon ?? null,
    // Exports from before 27.1 lack these two, which leaves the defaults.
    enableSsh:
      row.enable_ssh === undefined ? undefined : Boolean(row.enable_ssh),
    sshPort: row.ssh_port ?? undefined,
    useSocks5: Boolean(row.use_socks5),
    socks5Host: row.socks5_host,
    socks5Port: row.socks5_port,
    socks5Username: row.socks5_username,
    socks5Password: row.socks5_password,
    socks5ProxyChain: row.socks5_proxy_chain,
    portKnockSequence: row.port_knock_sequence,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

async function importHosts(
  importDb: Database.Database,
  userId: string,
  credentialIds: IdMap,
  summary: ImportSummary,
): Promise<void> {
  const repository = createCurrentHostRepository();
  const logins = byHostId(readTable(importDb, "host_protocol_auth"));
  const pluginSettings = byHostId(readTable(importDb, "plugin_settings"));
  const ids: IdMap = new Map();
  const createdIds: number[] = [];
  const linked: Array<{ id: number; row: Row }> = [];

  for (const row of readTable(importDb, "ssh_data")) {
    try {
      const existingId = await repository.findIdForImportIdentity(
        userId,
        row.ip as string,
        row.port as number,
        row.username as string,
      );
      if (existingId !== null) {
        ids.set(row.id, existingId);
        summary.skippedItems++;
        continue;
      }

      const host = hostFromRow(row, userId, credentialIds);
      host.defaultOverrides = JSON.stringify(
        await applyHostDefaultsToWrite({
          ownerId: userId,
          hostId: null,
          columns: host,
          body: host,
        }),
      );
      host.jumpHosts = null;
      const created = await repository.createEncryptedForUser(userId, host);
      const hostId = Number(created.id);
      ids.set(row.id, hostId);
      createdIds.push(hostId);
      if (row.jump_hosts || row.parent_host_id)
        linked.push({ id: hostId, row });
      await applyPluginHostImportSettings(
        hostId,
        importedHostPluginSettings(row, pluginSettings.get(row.id) ?? []),
        userId,
      );
      await importHostProtocolLogins(
        logins.get(row.id) ?? [],
        hostId,
        userId,
        credentialIds,
      );
      summary.sshHostsImported++;
    } catch (error) {
      summary.errors.push(`SSH host import error: ${getErrorMessage(error)}`);
    }
  }

  // Last, since a jump or parent host may come later in the file.
  for (const { id, row } of linked) {
    try {
      const parentHostId = ids.get(row.parent_host_id);
      if (parentHostId) {
        await repository.updateForUser(userId, id, { parentHostId });
      }
      const jumps = JSON.parse(String(row.jump_hosts || "null"));
      const mapped = remapImportedJumpHosts(jumps, ids);
      if (!mapped) continue;
      await repository.updateForUser(userId, id, {
        jumpHosts: JSON.stringify(mapped),
      });
    } catch (error) {
      summary.errors.push(
        `${String(row.name || row.ip)} was imported without its jump hosts: ${getErrorMessage(error)}`,
      );
    }
  }

  await applyDefaultsAfterHostWrites(createdIds);
  for (const hostId of createdIds) {
    pluginEvents.emit(TOPICS.hostCreated, { hostId, userId });
  }
}

async function importSettings(
  importDb: Database.Database,
  summary: ImportSummary,
): Promise<void> {
  const repository = createCurrentSettingsRepository();
  const rows = readTable(importDb, "settings") as unknown as SettingData[];
  for (const { key, value } of rows) {
    if (!isImportableSetting(key)) continue;
    try {
      await repository.upsert(key, value);
      summary.settingsImported++;
    } catch (error) {
      summary.errors.push(
        `Setting import error (${key}): ${getErrorMessage(error)}`,
      );
    }
  }
}

/** Adds what an export holds to a user, leaving what they already have. */
export async function importDatabase(
  importDb: Database.Database,
  user: { id: string; isAdmin: boolean },
): Promise<ImportSummary> {
  const summary: ImportSummary = {
    sshHostsImported: 0,
    sshCredentialsImported: 0,
    pluginItemsImported: 0,
    credentialUsageImported: 0,
    settingsImported: 0,
    skippedItems: 0,
    errors: [],
  };

  const credentialIds = await importCredentials(importDb, user.id, summary);
  await importHosts(importDb, user.id, credentialIds, summary);

  const pluginRows = await importUserPluginRows(importDb, user.id);
  summary.pluginItemsImported += pluginRows.imported;
  summary.skippedItems += pluginRows.skipped;
  summary.errors.push(...pluginRows.errors);

  const hostDefaults = await importHostDefaults(importDb, user.id);
  summary.skippedItems += hostDefaults.skipped;
  if (hostDefaults.imported > 0) await recompute({ userIds: [user.id] });

  // Settings are for the whole server, so only an admin brings them along.
  if (user.isAdmin) await importSettings(importDb, summary);
  return summary;
}
