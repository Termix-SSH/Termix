/**
 * Core's own sync entities, registered the same way a plugin registers one.
 *
 * Order values leave room between them (10, 30, 50...) so a plugin can slot
 * an entity in without renumbering; anything referenced syncs first.
 */

import { and, eq, getTableColumns } from "drizzle-orm";
import type { SyncRow } from "../plugins/sdk/backend.js";
import type { PluginManifest } from "../plugins/sdk/manifest.js";
import {
  hosts,
  sshCredentials,
  hostTemplates,
  smartFolders,
  sshFolders,
  userPreferences,
} from "../database/db/schema.js";
import {
  CORE_OWNER,
  listEntities,
  registerEntity,
} from "../plugins/sync-registry.js";
import { FieldCrypto } from "../crypto/field-crypto.js";
import { DataCrypto } from "../crypto/data-crypto.js";
import { ageUpdate } from "../database/repositories/credential-repository.js";
import {
  findHostProtocol,
  secretFieldKeys,
} from "../hosts/protocol-auth/registry.js";
import { syncLogger } from "../logging/logger.js";
import { loadedPlugins } from "../plugins/loaded.js";
import { pluginEvents, TOPICS } from "../plugins/events.js";
import { singletonSyncId, type ResolveSyncId } from "./wire.js";
import { listProtocolLoginsForHosts } from "../hosts/protocol-auth/logins.js";
import type { HostProtocolLogin } from "../database/repositories/host-protocol-auth-repository.js";
import { strongerGrant } from "../database/repositories/rbac-access-repository.js";
import { parseDefaultOverrides } from "../../types/host-defaults.js";
import {
  exportHostPluginSettings,
  exportLinkedHostPluginSettings,
  importHostPluginSettings,
  importLinkedHostPluginSettings,
} from "./host-plugin-settings.js";
import {
  exportProtocolLogins,
  exportSharedProtocolLogins,
  listStoredProtocols,
  importProtocolLogins,
} from "./host-protocol-auth.js";
import {
  coversHostDefault,
  eraseHostDefault,
  loadAdminDefaults,
  loadHostDefaults,
  writeAdminDefaults,
  writeHostDefault,
} from "./host-defaults.js";
import {
  connectLevelSees,
  withoutOwnerPrivateOptions,
} from "../hosts/host-normalizers.js";
import { parseSshOptions } from "../hosts/ssh-options.js";
import { decodeSetup } from "../hosts/templates/setup.js";
import { templateFromWire, templateToWire } from "./host-templates.js";
import { getErrorMessage } from "../utils/error-message.js";

const CREDENTIAL_REFERENCE = {
  field: "credentialId",
  syncField: "credentialSyncId",
  entityType: "sshCredentials",
} as const;

const HOST_REFERENCES = [
  CREDENTIAL_REFERENCE,
  {
    field: "parentHostId",
    syncField: "parentHostSyncId",
    entityType: "hosts",
  },
  { field: "jumpHosts[].hostId", entityType: "hosts" },
] as const;

/** Columns that only mean something on the device that holds them. */
const HOST_LOCAL_FIELDS = [
  "connectionOrigin",
  "localOnly",
  "sharedSource",
  "hostKeyLastVerified",
  "hostKeyChangedAt",
  "hostKeyTrustedBy",
];

/** A key taken from another device was not trusted by anyone here. */
function replacedHostKey(current: SyncRow, next: SyncRow): SyncRow {
  const key = next.hostKeyFingerprint;
  if (key === undefined || key === current.hostKeyFingerprint) return {};
  return {
    hostKeyTrustedBy: null,
    hostKeyChangedAt:
      key && current.hostKeyFingerprint ? new Date().toISOString() : null,
  };
}

/**
 * A device from before the careful mark sends a host without it, and with
 * overrides that no longer say the host set it itself.
 */
function keptCarefulMark(current: SyncRow, next: SyncRow): SyncRow {
  if (next.careful !== undefined || next.defaultOverrides === undefined) {
    return {};
  }
  const before = parseDefaultOverrides(current.defaultOverrides);
  const sent = parseDefaultOverrides(next.defaultOverrides);
  if (!sent?.core || !before?.core?.includes("careful")) return {};
  return {
    defaultOverrides: JSON.stringify({
      ...sent,
      core: [...new Set([...sent.core, "careful"])].sort(),
    }),
  };
}

/**
 * A device from before secret ages sends a new password or key with no date of
 * its own, so it is stamped here.
 */
function syncedSecretAge(current: SyncRow, next: SyncRow): SyncRow {
  const userId = String(current.userId);
  const dataKey = DataCrypto.getUserDataKey(userId);
  if (!dataKey) return {};
  const age = ageUpdate(
    DataCrypto.decryptRecord("ssh_credentials", current, userId, dataKey),
    next,
  );
  const sent = next.secretChangedAt;
  if (sent !== undefined && sent !== current.secretChangedAt) {
    delete age.secretChangedAt;
  }
  return age;
}

/** Adds the plugin settings and protocol logins of a user's hosts. */
async function hostSerializer(rows: SyncRow[], userId: string) {
  const ids = rows
    .map((row) => row.id)
    .filter((id): id is number => typeof id === "number");
  const settings = (await ownerIsLinked(userId))
    ? await exportLinkedHostPluginSettings(ids)
    : await exportHostPluginSettings(ids);
  const logins =
    ids.length > 0
      ? await listProtocolLoginsForHosts(ids, userId)
      : new Map<number, HostProtocolLogin[]>();
  return async (
    row: SyncRow,
    resolveSyncId: ResolveSyncId,
  ): Promise<SyncRow> => ({
    ...row,
    pluginSettings: settings.get(Number(row.id)) ?? {},
    protocolAuth: await exportProtocolLogins(
      logins.get(Number(row.id)) ?? [],
      resolveSyncId,
    ),
  });
}

let registered = false;

/** Registers core's entities. Idempotent. */
export function registerCoreSyncEntities(): void {
  if (
    registered &&
    listEntities().some((entity) => entity.owner === CORE_OWNER)
  )
    return;
  registered = true;

  registerEntity(
    CORE_OWNER,
    {
      type: "sshCredentials",
      table: sshCredentials,
      order: 10,
      encryptedFields: FieldCrypto.fieldsFor("ssh_credentials"),
      readOnlyFields: [
        "usageCount",
        "lastUsed",
        "sharedSource",
        "localOnly",
        "secretReminderSentAt",
      ],
      shouldSync: (row) => !row.sharedSource && !row.localOnly,
      permissions: {
        create: "credentials.create",
        update: "credentials.edit",
        delete: "credentials.delete",
      },
      afterWrite: async ({ id, userId, created }) => {
        if (id === null || created) return;
        const { SharedHostSecretsManager } =
          await import("../rbac/shared-host-secrets-manager.js");
        await SharedHostSecretsManager.getInstance().resyncHostsForCredential(
          id,
          userId,
        );
        const { SharedCredentialSecretsManager } =
          await import("../rbac/shared-credential-secrets-manager.js");
        await SharedCredentialSecretsManager.getInstance().resyncCredential(
          id,
          userId,
        );
      },
      remove: async (row, userId, mode) => {
        const { deleteOwnedCredential } =
          await import("../hosts/delete-credential.js");
        await deleteOwnedCredential(userId, row.id as number, { mode });
      },
    },
    {
      matchUnsynced: ["name", "authType"],
      onReplace: syncedSecretAge,
      // A credential shared with the user can back their own host.
      canReference: async (userId, _ownerId, id) => {
        const { findUsableCredential } =
          await import("../hosts/usable-credential.js");
        return (await findUsableCredential(id, userId)) !== null;
      },
    },
  );

  // vaultProfiles (order 20) belongs to the vault plugin.

  registerEntity(
    CORE_OWNER,
    {
      type: "smartFolders",
      table: smartFolders,
      order: 35,
      // A saved view of the hosts, so seeing them is all it takes.
      permissions: {
        create: "hosts.view",
        update: "hosts.view",
        delete: "hosts.view",
      },
    },
    { matchUnsynced: ["name"] },
  );

  registerEntity(
    CORE_OWNER,
    {
      type: "sshFolders",
      table: sshFolders,
      order: 30,
      references: [CREDENTIAL_REFERENCE],
      readOnlyFields: ["localOnly"],
      shouldSync: (row) => !row.localOnly,
      permissions: {
        create: "hosts.create",
        update: "hosts.edit",
        delete: "hosts.delete",
      },
      // Two devices can make the same folder before they hear of each other.
      // The hosts in a renamed one come with writes of their own.
      afterWrite: async ({ id, userId, wire, before }) => {
        if (await ownerIsLinked(userId)) return;
        const {
          createCurrentFolderAccessRepository,
          createCurrentHostFolderRepository,
        } = await import("../database/repositories/factory.js");
        if (id !== null)
          await createCurrentHostFolderRepository().dropNamesakes(userId, id);
        if (!before || before.name === wire.name) return;
        await createCurrentFolderAccessRepository().renameFolder(
          userId,
          String(before.name),
          String(wire.name),
        );
      },
      remove: async (row, userId, mode) => {
        const { deleteFolderRow } = await import("../hosts/delete-folder.js");
        await deleteFolderRow(userId, String(row.name), { mode });
      },
    },
    { matchUnsynced: ["name"] },
  );

  registerEntity(
    CORE_OWNER,
    {
      type: "hosts",
      table: hosts,
      order: 50,
      encryptedFields: FieldCrypto.fieldsFor("ssh_data"),
      readOnlyFields: [...HOST_LOCAL_FIELDS],
      references: HOST_REFERENCES,
      shouldSync: (row) => !row.localOnly && !row.sharedSource,
      permissions: {
        create: "hosts.create",
        update: "hosts.edit",
        delete: "hosts.delete",
      },
      serialize: async (row, resolveSyncId) =>
        (await hostSerializer([row], String(row.userId)))(row, resolveSyncId),
      afterWrite: async ({ id, userId, wire, created, resolveId, before }) => {
        if (id === null) return;
        // The server owns host defaults: it keeps what the host set itself
        // and resolves the rest. A desktop takes the server's values as sent.
        const onServer = !(await ownerIsLinked(userId));
        if (onServer) {
          await importHostPluginSettings(
            id,
            wire.pluginSettings,
            parseDefaultOverrides(wire.defaultOverrides),
            String(userId),
          );
        } else {
          await importLinkedHostPluginSettings(id, wire.pluginSettings);
        }
        await importProtocolLogins(id, userId, wire.protocolAuth, resolveId);
        await dropInvalidParent(userId, id);
        if (onServer) {
          const { applyDefaultsAfterHostWrite } =
            await import("../hosts/defaults/index.js");
          await applyDefaultsAfterHostWrite(id);
        }
        const { followHostWrite } =
          await import("../hosts/follow-host-write.js");
        await followHostWrite(
          userId,
          id,
          onServer ? (wire.folder as string | null | undefined) : null,
          { isNew: created, from: before?.folder as string | null },
        );
        if (created) {
          pluginEvents.emit(TOPICS.hostCreated, { hostId: id, userId });
        }
      },
      remove: async (row, userId, mode) => {
        const { deleteOwnedHost } = await import("../hosts/delete-host.js");
        await deleteOwnedHost(userId, row.id as number, { mode });
      },
    },
    {
      prepareSerialize: hostSerializer,
      // A server whose plugin rejects a setting (another version, a field the
      // user may not write) skips it without failing the write.
      verifyFields: ["pluginSettings"],
      conflictIgnore: [
        "defaultOverrides",
        "hostKeyFingerprint",
        "hostKeyType",
        "hostKeyAlgorithm",
        "hostKeyFirstSeen",
      ],
      onReplace: (current, next) => ({
        ...replacedHostKey(current, next),
        ...keptCarefulMark(current, next),
      }),
      matchUnsynced: ["connectionType", "name", "ip", "port"],
      canReference: async (userId, _ownerId, id) => {
        const { PermissionManager } =
          await import("../rbac/permission-manager.js");
        const access = await PermissionManager.getInstance().canAccessHost(
          userId,
          id,
          "view",
        );
        return access.hasAccess;
      },
    },
  );

  // After hosts and credentials, which a template links to.
  registerEntity(
    CORE_OWNER,
    {
      type: "hostTemplates",
      table: hostTemplates,
      order: 58,
      // One made from a host kept on this device stays here with it.
      shouldSync: (row) => !decodeSetup(row.setup).localOnly,
      permissions: {
        create: "hosts.create",
        update: "hosts.create",
        delete: "hosts.create",
      },
      serialize: templateToWire,
      deserialize: templateFromWire,
    },
    { matchUnsynced: ["name", "setup"] },
  );

  // After hosts: a folder's jump chain names hosts by syncId.
  registerEntity(
    CORE_OWNER,
    { type: "hostDefaults", table: null, order: 60 },
    {
      load: loadHostDefaults,
      write: writeHostDefault,
      erase: eraseHostDefault,
      covers: (syncId) => coversHostDefault(syncId, activeManifest),
    },
  );

  registerEntity(
    CORE_OWNER,
    { type: "hostDefaultsAdmin", table: null, order: 7, singleton: true },
    {
      readOnly: true,
      load: loadAdminDefaults,
      write: writeAdminDefaults,
      erase: async () => {},
    },
  );

  // dashboardServiceLinks (70) and homepageItems (80) belong to homepage.

  registerEntity(CORE_OWNER, {
    type: "userPreferences",
    table: userPreferences,
    order: 90,
    singleton: true,
    readOnlyFields: ["storageMode"],
    // A keybinding parameter a plugin declares with a syncEntity holds a
    // local row id of that entity; the wire carries its syncId.
    serialize: (row, resolveSyncId) =>
      mapKeybindingReferences(row, async (entityType, value) => {
        const id = Number(value);
        // One with no row here was kept as the sync id it came with.
        return Number.isInteger(id) ? resolveSyncId(entityType, id) : value;
      }),
    deserialize: (row, resolveId) =>
      mapKeybindingReferences(row, async (entityType, value) => {
        const id = await resolveId(entityType, value);
        return id === null ? value : String(id);
      }),
  });

  registerEntity(
    CORE_OWNER,
    { type: "pluginUserSettings", table: null, order: 95 },
    {
      load: loadPluginUserSettings,
      write: writePluginUserSetting,
      erase: erasePluginUserSetting,
      covers: (syncId) => !!activeManifest(syncId.split(":")[0]),
    },
  );

  registerEntity(
    CORE_OWNER,
    { type: "accountProfile", table: null, order: 5, singleton: true },
    {
      readOnly: true,
      load: loadAccountProfile,
      write: writeAccountProfile,
      erase: async () => {},
    },
  );

  registerEntity(
    CORE_OWNER,
    { type: "sharedCredentials", table: null, order: 15 },
    {
      readOnly: true,
      load: loadSharedCredentialRows,
      write: (userId, wire) => writeSharedCopy("sshCredentials", userId, wire),
      erase: (userId, syncId) =>
        eraseSharedCopy("sshCredentials", userId, syncId),
    },
  );

  registerEntity(
    CORE_OWNER,
    { type: "sharedHosts", table: null, order: 55 },
    {
      readOnly: true,
      load: loadSharedHosts,
      write: (userId, wire) => writeSharedCopy("hosts", userId, wire),
      erase: (userId, syncId) => eraseSharedCopy("hosts", userId, syncId),
    },
  );
}

/**
 * Rewrites every keybinding parameter whose declaration names a sync entity,
 * keeping the column's storage form. A value that does not map becomes null.
 */
export async function mapKeybindingReferences(
  row: SyncRow,
  map: (entityType: string, value: string) => Promise<string | null>,
): Promise<SyncRow> {
  const stored = row.customKeybindings;
  if (typeof stored !== "string" || !stored) return row;
  let bindings: unknown;
  try {
    bindings = JSON.parse(stored);
  } catch {
    return row;
  }
  if (!Array.isArray(bindings)) return row;
  const { findKeybindingAction } =
    await import("../preferences/keybinding-validation.js");
  let changed = false;
  for (const binding of bindings) {
    const action = (binding as { action?: Record<string, unknown> } | null)
      ?.action;
    if (!action || typeof action.type !== "string") continue;
    const params = findKeybindingAction(action.type)?.params ?? {};
    for (const [name, param] of Object.entries(params)) {
      const value = action[name];
      if (!param.syncEntity || typeof value !== "string" || !value) continue;
      action[name] = await map(param.syncEntity, value);
      changed = true;
    }
  }
  return changed
    ? { ...row, customKeybindings: JSON.stringify(bindings) }
    : row;
}

/**
 * Whether a row's owner is linked to a server, which makes this side a
 * desktop for that row. Every linked account syncs, not only the active one.
 */
async function ownerIsLinked(userId: unknown): Promise<boolean> {
  const { isLinked } = await import("./client/link-store.js");
  return isLinked(String(userId)).catch(() => false);
}

/** A synced parent link that would make a cycle here is dropped. */
async function dropInvalidParent(userId: string, hostId: number) {
  const { createCurrentRepositoryContext } =
    await import("../database/repositories/factory.js");
  const db = createCurrentRepositoryContext().drizzle;
  const [row] = await db
    .select({ parentHostId: hosts.parentHostId })
    .from(hosts)
    .where(and(eq(hosts.id, hostId), eq(hosts.userId, userId)))
    .limit(1);
  if (typeof row?.parentHostId !== "number") return;
  const { validateParentHostId } =
    await import("../hosts/host-parent-validation.js");
  if (await validateParentHostId(userId, [hostId], row.parentHostId)) {
    await db
      .update(hosts)
      .set({ parentHostId: null })
      .where(and(eq(hosts.id, hostId), eq(hosts.userId, userId)));
  }
}

export function activeManifests(): PluginManifest[] {
  try {
    return loadedPlugins()
      .list()
      .filter((plugin) => plugin.state === "active" && plugin.manifest)
      .map((plugin) => plugin.manifest as PluginManifest);
  } catch {
    return [];
  }
}

function activeManifest(pluginId: string): PluginManifest | undefined {
  return activeManifests().find((manifest) => manifest.id === pluginId);
}

async function loadPluginUserSettings(userId: string): Promise<SyncRow[]> {
  const { declaredFields, getSetting } = await import("../plugins/settings.js");
  const { createCurrentPluginSettingsRepository } =
    await import("../database/repositories/factory.js");
  const repository = createCurrentPluginSettingsRepository();
  const rows: SyncRow[] = [];
  for (const manifest of activeManifests()) {
    const fields = declaredFields(manifest, "user");
    if (fields.length === 0) continue;
    const stored = new Set(
      (await repository.getAll(manifest.id, "user", userId))
        .filter((row) => row.value !== null)
        .map((row) => row.key),
    );
    for (const field of fields) {
      if (!stored.has(field.key)) continue;
      rows.push({
        syncId: `${manifest.id}:${field.key}`,
        pluginId: manifest.id,
        key: field.key,
        value: await getSetting(manifest, "user", userId, field.key),
      });
    }
  }
  return rows;
}

async function writePluginUserSetting(userId: string, wire: SyncRow) {
  const manifest = activeManifest(String(wire.pluginId));
  if (!manifest) return;
  const { setSetting } = await import("../plugins/settings.js");
  const error = await setSetting(
    manifest,
    "user",
    userId,
    String(wire.key),
    wire.value,
  );
  if (error) throw new Error(error);
}

async function erasePluginUserSetting(userId: string, syncId: string) {
  const [pluginId, ...rest] = syncId.split(":");
  const { createCurrentPluginSettingsRepository } =
    await import("../database/repositories/factory.js");
  await createCurrentPluginSettingsRepository().delete(
    pluginId,
    "user",
    userId,
    rest.join(":"),
  );
}

async function loadAccountProfile(userId: string): Promise<SyncRow[]> {
  const { createCurrentUserRepository, createCurrentRoleRepository } =
    await import("../database/repositories/factory.js");
  const user = await createCurrentUserRepository().findById(userId);
  if (!user) return [];
  const { PermissionManager } = await import("../rbac/permission-manager.js");
  const roles = await createCurrentRoleRepository().listUserRoles(userId);
  return [
    {
      syncId: singletonSyncId("accountProfile"),
      remoteUserId: userId,
      username: user.username,
      isAdmin: !!user.isAdmin,
      roles: roles.map((role) => role.roleName).sort(),
      permissions: (
        await PermissionManager.getInstance().getUserPermissions(userId)
      ).toSorted(),
    },
  ];
}

async function writeAccountProfile(userId: string, wire: SyncRow) {
  const { updateLink } = await import("./client/link-store.js");
  // The account being synced, which need not be the active one.
  await updateLink(
    {
      remoteUserId: (wire.remoteUserId as string) ?? null,
      remoteUsername: (wire.username as string) ?? null,
      account: {
        remoteUserId: wire.remoteUserId as string,
        username: wire.username as string,
        isAdmin: !!wire.isAdmin,
        roles: (wire.roles as string[]) ?? [],
        permissions: (wire.permissions as string[]) ?? [],
      },
    },
    userId,
  );
  if (typeof wire.username === "string" && wire.username) {
    const { createCurrentUserRepository } =
      await import("../database/repositories/factory.js");
    const users = createCurrentUserRepository();
    const current = await users.findById(userId);
    if (!current || current.username === wire.username) return;
    // Two servers can have the same name; the second account keeps its own.
    const taken = await users.findByUsername(wire.username);
    if (taken && taken.id !== userId) return;
    await users.update(userId, { username: wire.username });
  }
}

/** Host columns a shared copy never carries as the owner has them. */
const SHARED_HOST_DROP = [
  "id",
  "userId",
  "credentialId",
  "parentHostId",
  "pluginSettings",
  "protocolAuth",
  "quickActions",
  "createdAt",
  "updatedAt",
  "isShared",
  "permissionLevel",
  ...HOST_LOCAL_FIELDS,
];

const SECRET_LEVELS = new Set(["edit", "manage"]);

const SHARED_HOST_SECRETS = [
  "password",
  "key",
  "keyPassword",
  "sudoPassword",
  "socks5Password",
];

function withoutPasswords(value: unknown): unknown {
  let list: unknown = value;
  if (typeof value === "string") {
    try {
      list = JSON.parse(value);
    } catch {
      return value;
    }
  }
  if (!Array.isArray(list)) return value;
  const cleaned = list.map((node) =>
    node && typeof node === "object"
      ? { ...(node as Record<string, unknown>), password: null }
      : node,
  );
  return typeof value === "string" ? JSON.stringify(cleaned) : cleaned;
}

function withoutLoginSecrets(logins: SyncRow): SyncRow {
  const out: SyncRow = {};
  for (const [protocol, login] of Object.entries(logins)) {
    const entry = (login ?? {}) as Record<string, unknown>;
    const declared = findHostProtocol(protocol);
    const secretKeys = new Set(declared ? secretFieldKeys(declared) : []);
    const fields = Object.fromEntries(
      Object.entries((entry.fields ?? {}) as Record<string, unknown>).filter(
        ([key]) => !secretKeys.has(key),
      ),
    );
    out[protocol] = { ...entry, password: null, fields };
  }
  return out;
}

const HOST_TEXT_COLUMNS = new Set(
  Object.entries(getTableColumns(hosts))
    .filter(([, column]) => column.dataType === "string")
    .map(([field]) => field),
);

/**
 * A resolved host field back in the form its column stores, as an owned host
 * sends it: the resolver parses JSON columns and turns the "true"/"false" of
 * forceKeyboardInteractive into a boolean, which a text column cannot bind.
 */
function storedForm(field: string, value: unknown): unknown {
  if (value !== null && typeof value === "object") return JSON.stringify(value);
  if (typeof value === "boolean" && HOST_TEXT_COLUMNS.has(field)) {
    return String(value);
  }
  return value;
}

/** SSH options name files on the owner's side, which stay with the owner. */
function withoutOwnerPaths(field: string, value: unknown): unknown {
  if (field !== "sshOptions" || !value) return value;
  return withoutOwnerPrivateOptions(parseSshOptions(value));
}

/** The columns of a shared host, without its secrets when they stay here. */
function sharedHostColumns(
  host: SyncRow,
  withheld: boolean,
  level: string,
): SyncRow {
  const columns = getTableColumns(hosts) as Record<
    string,
    { notNull: boolean } | undefined
  >;
  const wire: SyncRow = {};
  for (const [field, value] of Object.entries(host)) {
    if (SHARED_HOST_DROP.includes(field) || field === "loginRequired") continue;
    const seen =
      level !== "connect" ||
      connectLevelSees(field) ||
      field.startsWith("hostKey");
    if (seen) wire[field] = storedForm(field, withoutOwnerPaths(field, value));
    // Sent empty, so an older copy does not keep it.
    else if (columns[field]?.notNull === false) wire[field] = null;
  }
  // Always sent, so a copy never keeps a login the share no longer has.
  for (const field of SHARED_HOST_SECRETS) {
    wire[field] = (!withheld && wire[field]) || null;
  }
  if (withheld) {
    wire.socks5ProxyChain = withoutPasswords(wire.socks5ProxyChain);
  }
  return wire;
}

async function loadSharedHosts(userId: string): Promise<SyncRow[]> {
  const {
    createCurrentRbacAccessRepository,
    createCurrentRoleRepository,
    createCurrentHostResolutionRepository,
    createCurrentUserRepository,
  } = await import("../database/repositories/factory.js");
  const roleIds = await createCurrentRoleRepository().listUserRoleIds(userId);
  const entries =
    await createCurrentRbacAccessRepository().listVisibleHostAccessEntries(
      userId,
      roleIds,
    );
  const hostRepository = createCurrentHostResolutionRepository();
  const owned = await hostRepository.listOwnedHostIds(userId);
  const grants = new Map<number, (typeof entries)[number]>();
  for (const entry of entries) {
    if (owned.has(entry.hostId)) continue;
    const current = grants.get(entry.hostId);
    grants.set(entry.hostId, current ? strongerGrant(current, entry) : entry);
  }
  if (grants.size === 0) return [];
  const levels = new Map(
    [...grants].map(([hostId, grant]) => [hostId, grant.permissionLevel]),
  );
  const pluginSettings = await exportHostPluginSettings([...levels.keys()], {
    userId,
    levels,
  });

  const { hostResolverFor } = await import("../hosts/host-resolver.js");
  // A host shared without its login still syncs. The copy has no login and
  // connects through the server, which asks for one.
  const resolveHost = await hostResolverFor(userId, [...levels.keys()], {
    allowMissingLogin: true,
    withoutPluginSettings: true,
  });
  const protocols = await listStoredProtocols([...levels.keys()]);
  const users = createCurrentUserRepository();
  const ownerNames = new Map<string, string>();
  const rows: SyncRow[] = [];

  for (const [hostId, permissionLevel] of levels) {
    try {
      const host = (await resolveHost(hostId)) as unknown as SyncRow | null;
      if (!host || typeof host.syncId !== "string") continue;
      const loginRequired = host.loginRequired === true;
      const ownerId = String(host.userId);
      if (!ownerNames.has(ownerId)) {
        ownerNames.set(
          ownerId,
          (await users.findById(ownerId))?.username ?? "",
        );
      }

      // Connect and view recipients reach the host through the server, so
      // their copy carries no login.
      const withheld = loginRequired || !SECRET_LEVELS.has(permissionLevel);
      const wire = sharedHostColumns(host, withheld, permissionLevel);
      wire.jumpHosts = await jumpHostsToSyncIds(host.jumpHosts);
      wire.pluginSettings = pluginSettings.get(hostId) ?? {};
      const protocolAuth = await exportSharedProtocolLogins(
        host,
        userId,
        protocols.get(hostId) ?? [],
      );
      wire.protocolAuth = withheld
        ? withoutLoginSecrets(protocolAuth)
        : protocolAuth;
      wire.syncId = host.syncId;
      wire.shared = {
        hostId,
        owner: ownerNames.get(ownerId) ?? "",
        permissionLevel,
        ...(withheld ? { secretWithheld: true } : {}),
        ...(loginRequired ? { loginRequired: true } : {}),
      };
      rows.push(wire);
    } catch (error) {
      syncLogger.warn("Could not include a shared host in sync", {
        operation: "sync_shared_host",
        hostId,
        error: getErrorMessage(error),
      });
    }
  }
  return rows;
}

async function jumpHostsToSyncIds(value: unknown): Promise<string | null> {
  if (!Array.isArray(value) || value.length === 0) return null;
  const jumps = value.filter(
    (item): item is { hostId: number } => typeof item?.hostId === "number",
  );
  const { createCurrentHostResolutionRepository } =
    await import("../database/repositories/factory.js");
  const syncIds = await createCurrentHostResolutionRepository().listHostSyncIds(
    jumps.map((jump) => jump.hostId),
  );
  const mapped = jumps.flatMap((jump) => {
    const syncId = syncIds.get(jump.hostId);
    return syncId ? { ...jump, hostId: syncId } : [];
  });
  return JSON.stringify(mapped);
}

async function loadSharedCredentialRows(userId: string): Promise<SyncRow[]> {
  const { loadSharedCredentials } =
    await import("../credentials/shared-credentials.js");
  return (await loadSharedCredentials(userId)).flatMap(
    ({ grant, row, usable, ownerUsername }) => {
      if (!usable || typeof row.syncId !== "string") return [];
      // A use grant connects through the server and never ships the secret.
      const withheld = grant.permissionLevel !== "manage";
      return {
        syncId: row.syncId,
        name: row.name,
        description: row.description ?? null,
        tags: row.tags ?? null,
        authType: usable.authType,
        username: usable.username ?? null,
        password: withheld ? null : (usable.password ?? null),
        privateKey: withheld ? null : (usable.privateKey ?? null),
        keyPassword: withheld ? null : (usable.keyPassword ?? null),
        keyType: usable.keyType ?? null,
        publicKey: usable.publicKey ?? null,
        certPublicKey: usable.certPublicKey ?? null,
        shared: {
          credentialId: grant.credentialId,
          owner: ownerUsername ?? "",
          permissionLevel: grant.permissionLevel,
          ...(withheld ? { secretWithheld: true } : {}),
        },
      };
    },
  );
}

async function hasChosenOrigin(
  userId: string,
  syncId: unknown,
): Promise<boolean> {
  if (typeof syncId !== "string") return false;
  const { createCurrentRepositoryContext } =
    await import("../database/repositories/factory.js");
  const [row] = await createCurrentRepositoryContext()
    .drizzle.select({ connectionOrigin: hosts.connectionOrigin })
    .from(hosts)
    .where(and(eq(hosts.userId, userId), eq(hosts.syncId, syncId)))
    .limit(1);
  return !!row?.connectionOrigin;
}

/** Stores a read-only copy of something shared with the linked account. */
async function writeSharedCopy(
  entityType: "hosts" | "sshCredentials",
  userId: string,
  wire: SyncRow,
): Promise<void> {
  const { getEntity } = await import("../plugins/sync-registry.js");
  const { writeWireRow, createResolvers } = await import("./store.js");
  const entity = getEntity(entityType);
  if (!entity) return;
  const { shared, ...rest } = wire;
  const extra: SyncRow = { sharedSource: JSON.stringify(shared ?? {}) };
  // A copy that came without its login connects through the server, unless
  // the user already picked an origin for it (a device login sets local).
  const withheld =
    (shared as { secretWithheld?: unknown } | undefined)?.secretWithheld ===
    true;
  if (entityType === "hosts" && withheld) {
    // Servers before 27.1 leave these out instead of clearing them.
    for (const field of SHARED_HOST_SECRETS) rest[field] ??= null;
    if (!(await hasChosenOrigin(userId, rest.syncId))) {
      extra.connectionOrigin = "remote";
    }
  }
  await writeWireRow(entity, userId, rest, createResolvers(userId), extra);
}

async function eraseSharedCopy(
  entityType: "hosts" | "sshCredentials",
  userId: string,
  syncId: string,
): Promise<void> {
  const { getEntity } = await import("../plugins/sync-registry.js");
  const { deleteStoredRow, findStoredRow } = await import("./store.js");
  const entity = getEntity(entityType);
  if (!entity) return;
  const row = await findStoredRow(entity, userId, syncId);
  if (!row?.sharedSource) return;
  await deleteStoredRow(entity, userId, syncId, "drop");
}
