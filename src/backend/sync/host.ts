/**
 * What the sync provider plugin gets from core through ctx.sync.host: the
 * replica store, the change feed, the linked server registry, sessions and
 * a few helpers. Core stays neutral; the plugin decides what to do with it.
 */

import fs from "fs";
import os from "os";
import path from "path";
import { pipeline } from "stream/promises";
import * as tar from "tar";
import { and, eq, isNotNull } from "drizzle-orm";
import type { NextFunction, Request, Response } from "express";
import type { PluginSyncHost, SyncRow } from "../plugins/sdk/backend.js";
import { resolvePluginDesktopMode } from "../plugins/sdk/manifest.js";
import { AuthManager } from "../auth/auth-manager.js";
import { getLocalVersion } from "../utils/app-version.js";
import { syncLogger } from "../logging/logger.js";
import { sendCoreAlert } from "../notify/core-notify.js";
import { loadedPlugins } from "../plugins/loaded.js";
import {
  getEntity,
  listEntities,
  onEntitiesChanged,
  rowSyncs,
  type RegisteredSyncEntity,
} from "../plugins/sync-registry.js";
import {
  createCurrentHostRepository,
  createCurrentHostResolutionRepository,
  createCurrentPluginPermissionGrantRepository,
  createCurrentPluginRepository,
  createCurrentRepositoryContext,
  createCurrentSessionRepository,
  createCurrentSettingsRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import { resolveBrandingSettings } from "../preferences/branding-settings.js";
import { hosts, sshCredentials } from "../database/db/schema.js";
import { changeSyncIds, claimData } from "./client/owner.js";
import { forgetAdminDefaults } from "./host-defaults.js";
import {
  createResolvers,
  deleteStoredRow,
  findStoredIds,
  findStoredRow,
  listStoredRows,
  loadWireRow,
  loadWireRows,
  writeWireRow,
  type Resolvers,
  type WireRow,
} from "./store.js";
import {
  clearRecordErrors,
  deleteConflict,
  deleteRecordsForUser,
  getConflict,
  getRecord,
  listChanges,
  listConflicts,
  listRecordErrors,
  listRecords,
  putRecord,
  recordKey,
  restoredTo,
  saveConflict,
  setKept,
  setRecordError,
} from "./records.js";
import { losesOurs, orderSelfReferences, type Meeting } from "./wire.js";
import { onLocalWrite } from "./server/write-listeners.js";
import {
  answerTrash,
  parseTrashRefs,
  prepareTrash,
  type SyncTrash,
} from "../trash/sync.js";
import {
  createLink,
  deleteLink,
  getLink,
  listLinks,
  updateLink,
} from "./client/link-store.js";
import { createAccount, listAccounts, removeAccount } from "./accounts.js";
import { getActiveUserId, setActiveUserId } from "./active-account.js";
import {
  normalizeServerUrl,
  RemoteError,
  remoteFetch,
  remoteJson,
} from "./client/http.js";
import { applyElectronProxyConfig } from "./client/electron-proxy.js";
import { mergeAfterUpdate, type UpdatedRow } from "./client/after-update.js";
import { noteKept, relink, restoreKept } from "./client/kept.js";
import { defaultDeviceName, desktopConnectionOrigin } from "./client/device.js";
import { setAuthCookie, clearAuthCookie } from "../auth/session-cookie.js";
import { getErrorMessage } from "../utils/error-message.js";

type PluginMirror = Pick<PluginSyncHost["plugins"], "mirror" | "lastRemote">;

let mirror: PluginMirror | null = null;

/** Copying plugins needs the plugin runtime, so the sync feature hands it in. */
export function setPluginMirror(next: PluginMirror): void {
  mirror = next;
}

function pluginMirror(): PluginMirror {
  if (!mirror) throw new Error("Device sync has not started");
  return mirror;
}

function entityOf(type: string): RegisteredSyncEntity {
  const entity = getEntity(type);
  if (!entity) throw new Error(`Unknown sync entity "${type}"`);
  return entity;
}

/**
 * Whether the user keeps this row on this device only. What the server still
 * says about it changes nothing here, and its copy goes with the next push.
 */
async function staysHere(
  entity: RegisteredSyncEntity,
  userId: string,
  syncId: string,
): Promise<boolean> {
  if (entity.load || entity.write || entity.singleton) return false;
  const row = await findStoredRow(entity, userId, syncId);
  if (!row || row.sharedSource) return false;
  return !(await rowSyncs(entity, row));
}

function info(entity: RegisteredSyncEntity) {
  return {
    type: entity.type,
    owner: entity.owner,
    order: entity.order,
    readOnly: !!entity.readOnly,
    covers: entity.covers,
  };
}

/** Deletes every row that syncs, keeping local-only ones. */
async function wipeSyncedData(userId: string): Promise<void> {
  const entities = [...listEntities()].reverse();
  for (const entity of entities) {
    if (entity.readOnly) continue;
    try {
      if (entity.load) {
        for (const row of await entity.load(userId)) {
          await entity.erase?.(userId, String(row.syncId));
        }
        continue;
      }
      if (!entity.table || entity.singleton) continue;
      for (const row of await listStoredRows(entity, userId)) {
        if (!(await rowSyncs(entity, row))) continue;
        if (typeof row.syncId !== "string") continue;
        await deleteStoredRow(entity, userId, row.syncId, "drop");
      }
    } catch (error) {
      syncLogger.warn("Could not clear synced data", {
        operation: "sync_wipe",
        entityType: entity.type,
        error: getErrorMessage(error),
      });
    }
  }
}

/** Removes read-only copies of what other users shared with the account. */
async function removeSharedCopies(userId: string): Promise<void> {
  const db = createCurrentRepositoryContext().drizzle;
  const sharedHosts = await db
    .select({ id: hosts.id })
    .from(hosts)
    .where(and(eq(hosts.userId, userId), isNotNull(hosts.sharedSource)));
  const { deleteOwnedHost } = await import("../hosts/delete-host.js");
  for (const host of sharedHosts) {
    await deleteOwnedHost(userId, host.id, { mode: "drop" });
  }

  const sharedCredentials = await db
    .select({ id: sshCredentials.id })
    .from(sshCredentials)
    .where(
      and(
        eq(sshCredentials.userId, userId),
        isNotNull(sshCredentials.sharedSource),
      ),
    );
  const { deleteOwnedCredential } =
    await import("../hosts/delete-credential.js");
  for (const credential of sharedCredentials) {
    await deleteOwnedCredential(userId, credential.id, { mode: "drop" });
  }

  await forgetAdminDefaults(userId);

  // Features keep their own copies and know them by sync id.
  for (const record of (await listRecords(userId)).values()) {
    const entity = getEntity(record.entityType);
    if (!entity?.readOnly || entity.owner === "core") continue;
    await entity.erase?.(userId, record.syncId);
  }
}

async function ensureCoreEntities(): Promise<void> {
  const { registerCoreSyncEntities } = await import("./entities.js");
  registerCoreSyncEntities();
}

async function counts(userId: string): Promise<Record<string, number>> {
  await ensureCoreEntities();
  const result: Record<string, number> = {};
  for (const entity of listEntities()) {
    if (entity.readOnly) continue;
    try {
      if (entity.load) {
        result[entity.type] = (await entity.load(userId)).length;
        continue;
      }
      if (!entity.table) continue;
      let synced = 0;
      for (const row of await listStoredRows(entity, userId)) {
        if (await rowSyncs(entity, row)) synced += 1;
      }
      result[entity.type] = synced;
    } catch {
      result[entity.type] = 0;
    }
  }
  return result;
}

/** The ids of the hosts the user can connect to, their own or not. */
async function reachableHostIds(
  userId: string,
  syncIds: string[],
): Promise<Record<string, number>> {
  const found =
    await createCurrentHostResolutionRepository().listHostIdsBySyncIds(syncIds);
  const { PermissionManager } = await import("../rbac/permission-manager.js");
  const access =
    await PermissionManager.getInstance().hostAccessChecker(userId);
  return Object.fromEntries(
    [...found].filter(([, id]) => access(id).hasAccess),
  );
}

// What every 26.x app ships. Desktop 26.10 only turns its own copy of one back
// on when the server calls it bundled, not builtin.
const SHIPPED_WITH_OLD_DESKTOPS: ReadonlySet<string> = new Set([
  "alerts",
  "classic-layout",
  "classic-themes",
  "docker",
  "file-manager",
  "host-metrics",
  "host-status",
  "import-export",
  "remote-desktop",
  "serial",
  "snippets",
  "ssh-terminal",
  "sso",
  "sync",
  "telemetry",
  "totp",
  "tunnels",
  "webauthn",
]); // plugin-id-ok: the ids released desktops match on

async function listPluginsForDesktop() {
  const records = new Map(
    (await createCurrentPluginRepository().listAll()).map((record) => [
      record.id,
      record,
    ]),
  );
  const granted = new Map<string, string[]>();
  for (const grant of await createCurrentPluginPermissionGrantRepository().listAll()) {
    const own = granted.get(grant.pluginId) ?? [];
    own.push(grant.capability);
    granted.set(grant.pluginId, own);
  }
  const plugins = [];
  for (const plugin of loadedPlugins().list()) {
    plugins.push({
      id: plugin.id,
      name: plugin.manifest.name,
      version: plugin.manifest.version,
      source:
        plugin.source === "builtin" && SHIPPED_WITH_OLD_DESKTOPS.has(plugin.id)
          ? "bundled"
          : plugin.source,
      // A bundled plugin updated from a signed .tmxplug can be mirrored.
      artifact: !!plugin.artifact,
      enabled: records.get(plugin.id)?.state === "enabled",
      active: plugin.state === "active",
      desktop: resolvePluginDesktopMode(plugin.manifest),
      syncEntities: plugin.manifest.contributes?.syncEntities ?? [],
      granted: granted.get(plugin.id) ?? [],
    });
  }
  const { customRegistryKeys } = await import("../plugins/registries.js");
  return { plugins, registryKeys: await customRegistryKeys() };
}

async function sendPackage(
  pluginId: string,
  target: unknown,
): Promise<boolean> {
  const res = target as Response;
  const plugin = loadedPlugins()
    .list()
    .find((candidate) => candidate.id === pluginId);
  if (!plugin || (plugin.source !== "user" && !plugin.artifact)) return false;
  const artifact = plugin.artifact ?? "";
  res.setHeader("Content-Type", "application/gzip");
  if (fs.existsSync(artifact)) {
    const sig = `${artifact}.sig`;
    if (fs.existsSync(sig)) {
      res.setHeader(
        "X-Termix-Signature",
        Buffer.from(await fs.promises.readFile(sig, "utf8")).toString("base64"),
      );
    }
    await pipeline(fs.createReadStream(artifact), res).catch(() => {});
    return true;
  }
  const temp = path.join(
    os.tmpdir(),
    `termix-plugin-${pluginId}-${Date.now()}.tmxplug`,
  );
  try {
    await tar.c({ gzip: true, cwd: plugin.dir, file: temp }, ["."]);
    // A desktop that hangs up halfway only misses its copy.
    await pipeline(fs.createReadStream(temp), res).catch(() => {});
  } finally {
    await fs.promises.rm(temp, { force: true });
  }
  return true;
}

/** An edit made just before the delete never reached the server. */
async function keepRevived(
  entity: RegisteredSyncEntity,
  userId: string,
  revived: WireRow,
  wire: SyncRow,
): Promise<void> {
  const { syncId } = revived;
  const rows = new Map([[syncId, revived]]);
  await restoreKept(entity, userId, rows, syncId);
  const ours = rows.get(syncId) ?? revived;
  const record = await getRecord(userId, entity.type, syncId);
  if (record?.hash === ours.hash) return;
  if (losesOurs(entity, ours.wire, wire, "synced")) {
    await saveConflict(userId, entity.type, syncId, ours.wire, 0);
  }
}

/** Writes a row, and keeps what it takes the place of when that says more. */
async function putRow(
  entity: RegisteredSyncEntity,
  userId: string,
  wire: SyncRow,
  resolvers: Resolvers,
): Promise<void> {
  const { replaced, revived } = await writeWireRow(
    entity,
    userId,
    wire,
    resolvers,
  );
  if (replaced && losesOurs(entity, replaced, wire, "first")) {
    await saveConflict(userId, entity.type, String(wire.syncId), replaced, 0);
  }
  if (revived) await keepRevived(entity, userId, revived, wire);
  await noteKept(entity, userId, wire);
}

/** What only the built in sync feature uses, next to the published host. */
export interface SyncHostExtras {
  trash: SyncTrash;
  restoredTo: typeof restoredTo;
  relink: typeof relink;
  claimData: typeof claimData;
  /** Puts this device's version back, also of a host kept on it only. */
  keepMine: (type: string, userId: string, wire: SyncRow) => Promise<void>;
  /** Whether the server's row takes away something this device's one says. */
  losesOurs: (
    type: string,
    ours: SyncRow,
    theirs: SyncRow,
    meeting: Meeting,
  ) => boolean;
  /** See client/after-update.ts. */
  mergeAfterUpdate: (
    type: string,
    ours: WireRow,
    theirs: { row: SyncRow; revision: number },
    record: { hash: string | null; revision: number },
  ) => Promise<UpdatedRow>;
}

export function createSyncHost(): PluginSyncHost & SyncHostExtras {
  const authManager = AuthManager.getInstance();

  return {
    embedded: process.env.ELECTRON_EMBEDDED === "true",
    info: {
      appName: async () => {
        try {
          return (
            await resolveBrandingSettings(createCurrentSettingsRepository())
          ).appName;
        } catch {
          return "Termix";
        }
      },
      version: () => getLocalVersion(),
    },

    entities: {
      list: () => listEntities().map(info),
      get: (type) => {
        const entity = getEntity(type);
        return entity ? info(entity) : undefined;
      },
      ensureCore: () => ensureCoreEntities(),
      onChanged: (listener) => onEntitiesChanged(listener),
      onLocalWrite: (listener) => onLocalWrite(listener),
      idsOf: async (type, userId, syncIds) => {
        if (type === "hosts") return reachableHostIds(userId, syncIds);
        const entity = getEntity(type);
        if (!entity || entity.load) return {};
        return findStoredIds(entity, userId, syncIds);
      },
    },

    trash: {
      parse: parseTrashRefs,
      answer: answerTrash,
      prepare: prepareTrash,
    },

    restoredTo,
    relink,
    claimData,
    keepMine: async (type, userId, wire) => {
      const entity = entityOf(type);
      const syncId = String(wire.syncId);
      await putRow(entity, userId, wire, createResolvers(userId));
      // It is all here, and nothing of it goes to the server.
      if (await staysHere(entity, userId, syncId)) {
        await setKept(userId, type, syncId, null);
      }
    },
    losesOurs: (type, ours, theirs, meeting) =>
      losesOurs(entityOf(type), ours, theirs, meeting),
    mergeAfterUpdate: (type, ours, theirs, record) =>
      mergeAfterUpdate(entityOf(type), ours, theirs, record),

    replica: {
      resolvers: (userId, onMissing) => createResolvers(userId, onMissing),
      loadRows: async (type, userId, resolvers) => {
        const result = await loadWireRows(
          entityOf(type),
          userId,
          resolvers as Resolvers,
        );
        await restoreKept(entityOf(type), userId, result.rows);
        return { rows: result.rows, failed: result.failed };
      },
      loadRow: async (type, userId, syncId, resolvers) => {
        const entity = entityOf(type);
        const row = await loadWireRow(
          entity,
          userId,
          syncId,
          resolvers as Resolvers,
        );
        const rows = new Map(row ? [[syncId, row]] : []);
        await restoreKept(entity, userId, rows, syncId);
        return rows.get(syncId) ?? null;
      },
      writeRow: async (type, userId, wire, resolvers) => {
        const entity = entityOf(type);
        if (await staysHere(entity, userId, String(wire.syncId))) {
          return setKept(userId, type, String(wire.syncId), null);
        }
        await putRow(entity, userId, wire, resolvers as Resolvers);
      },
      deleteRow: async (type, userId, syncId) => {
        const entity = entityOf(type);
        if (!(await staysHere(entity, userId, syncId))) {
          // The server already has it in its trash.
          await deleteStoredRow(entity, userId, syncId, "drop");
        }
        await setKept(userId, type, syncId, null);
      },
      orderSelfReferences: (type, rows) =>
        orderSelfReferences(entityOf(type), rows as SyncRow[]),
      counts: (userId) => counts(userId),
      wipe: (userId) => wipeSyncedData(userId),
      regenerateSyncIds: (userId) => changeSyncIds(userId),
      removeSharedCopies: (userId) => removeSharedCopies(userId),
      records: {
        list: (userId) => listRecords(userId) as never,
        put: (userId, type, syncId, values) =>
          putRecord(userId, type, syncId, values),
        setError: (userId, type, syncId, reason, hash) =>
          setRecordError(userId, type, syncId, reason, hash),
        clearErrors: (userId) => clearRecordErrors(userId),
        listErrors: (userId) => listRecordErrors(userId) as never,
        deleteForUser: (userId) => deleteRecordsForUser(userId),
        key: (type, syncId) => recordKey(type, syncId),
      },
      conflicts: {
        save: (userId, type, syncId, row, revision) =>
          saveConflict(userId, type, syncId, row, revision),
        list: (userId) => listConflicts(userId) as never,
        get: (userId, id) => getConflict(userId, id) as never,
        delete: (userId, id) => deleteConflict(userId, id),
      },
    },

    feed: {
      withUserLock: async (userId, run) => {
        const { withUserLock } = await import("./server/feed.js");
        return withUserLock(userId, run);
      },
      changes: async (userId, cursor, limit, types) => {
        const { withUserLock, reconcileUser } =
          await import("./server/feed.js");
        const page = await withUserLock(userId, async () => {
          const { wire, unread } = await reconcileUser(userId);
          const records = await listChanges(userId, cursor, limit + 1, types);
          return { wire, unread, records };
        });
        const hasMore = page.records.length > limit;
        const records = [];
        for (const record of page.records.slice(0, limit)) {
          if (!getEntity(record.entityType)) continue;
          const row = record.deleted
            ? null
            : (page.wire.get(recordKey(record.entityType, record.syncId)) ??
              null);
          // A live record with no row failed to serialize; it comes again once
          // it changes, rather than arriving as a delete.
          if (!record.deleted && !row) continue;
          records.push({
            seq: record.seq,
            entityType: record.entityType,
            syncId: record.syncId,
            revision: record.revision,
            deleted: !!record.deleted,
            row,
          });
        }
        const slice = page.records.slice(0, limit);
        return {
          records,
          hasMore,
          nextCursor: slice.length ? slice[slice.length - 1].seq : cursor,
          entityTypes: listEntities().map((entity) => ({
            type: entity.type,
            owner: entity.owner,
            order: entity.order,
            readOnly: !!entity.readOnly,
          })),
          unread: page.unread,
        } as never;
      },
      parsePushOps: async (body) => {
        const { parsePushOps } = await import("./server/push.js");
        return parsePushOps(body) as never;
      },
      applyPush: async (userId, ops) => {
        const { withUserLock } = await import("./server/feed.js");
        const { applyPush } = await import("./server/push.js");
        return withUserLock(userId, () =>
          applyPush(userId, ops as never),
        ) as never;
      },
      listen: async (userId, res) => {
        const { addListener } = await import("./server/feed.js");
        return addListener(userId, res as Response);
      },
    },

    links: {
      list: () => listLinks() as never,
      get: (userId) => getLink(userId) as never,
      create: (link) => createLink(link) as never,
      update: (patch, userId) => updateLink(patch, userId) as never,
      remove: (userId) => deleteLink(userId),
    },

    accounts: {
      list: () => listAccounts(),
      create: () => createAccount(),
      setActive: (userId) => setActiveUserId(userId),
      activeId: () => getActiveUserId(),
      remove: (userId) => removeAccount(userId),
    },

    http: {
      json: (target, pathname, request) =>
        remoteJson(target, pathname, request),
      fetch: ((...args: Parameters<typeof remoteFetch>) =>
        remoteFetch(...args)) as never,
      normalizeServerUrl,
      isRemoteError: ((error: unknown) =>
        error instanceof RemoteError) as never,
    },

    sessions: {
      issueDesktop: (userId, options) =>
        authManager.generateJWTToken(userId, {
          expiresIn: `${options.days}d`,
          deviceType: "desktop",
          deviceInfo: options.deviceInfo,
        }),
      revoke: async (sessionId) => {
        await authManager.revokeSession(sessionId);
      },
      find: async (sessionId) => {
        const session =
          await createCurrentSessionRepository().findById(sessionId);
        return session
          ? { expiresAt: session.expiresAt, deviceInfo: session.deviceInfo }
          : null;
      },
      findUser: async (userId) => {
        const user = await createCurrentUserRepository().findById(userId);
        return user ? { id: user.id, username: user.username } : null;
      },
      verify: async (token) => {
        const payload = await authManager.verifyJWTToken(token);
        return payload && !payload.pendingTOTP && payload.sessionId
          ? { userId: payload.userId, sessionId: payload.sessionId }
          : null;
      },
      setCookie: (req, res, value, options) => {
        setAuthCookie(
          req as Request,
          res as Response,
          options?.name ?? "jwt",
          value,
          authManager.getSecureCookieOptions(
            req as Request,
            (options?.days ?? 30) * 24 * 60 * 60 * 1000,
          ),
        );
      },
      clearCookie: (req, res, name) => {
        clearAuthCookie(
          req as Request,
          res as Response,
          name ?? "jwt",
          authManager.getClearCookieOptions(req as Request),
        );
      },
      middleware: () => authManager.createAuthMiddleware(),
      desktopOnly: () => (_req: Request, res: Response, next: NextFunction) => {
        if (process.env.ELECTRON_EMBEDDED !== "true") {
          res.status(404).json({ error: "Not found" });
          return;
        }
        next();
      },
    },

    hosts: {
      findForSync: async (userId, syncId) => {
        const hostId =
          await createCurrentHostResolutionRepository().findHostIdBySyncId(
            syncId,
          );
        if (hostId === null) return null;
        const { PermissionManager } =
          await import("../rbac/permission-manager.js");
        const access = await PermissionManager.getInstance().canAccessHost(
          userId,
          hostId,
          "connect",
        );
        if (!access.hasAccess) return null;
        const row = await createCurrentHostRepository().findById(hostId);
        return { id: hostId, name: row?.name ?? row?.ip ?? null };
      },
      statusBySyncId: async (userId) => {
        const { hostStatus } =
          await import("../plugins/host-status-provider.js");
        const { PermissionManager } =
          await import("../rbac/permission-manager.js");
        const statuses = await hostStatus.statusesFor(userId, null);
        const entries = [...statuses.entries()];
        const allowed =
          await PermissionManager.getInstance().filterAccessibleHostIds(
            userId,
            entries.map(([id]) => id),
          );
        const syncIds =
          await createCurrentHostResolutionRepository().listHostSyncIds([
            ...allowed,
          ]);
        const result: Record<string, unknown> = {};
        for (const [id, entry] of entries) {
          const syncId = syncIds.get(id);
          if (syncId) result[syncId] = entry;
        }
        return result;
      },
    },

    plugins: {
      listForDesktop: listPluginsForDesktop as never,
      sendPackage,
      mirror: (link) => pluginMirror().mirror(link),
      lastRemote: () => pluginMirror().lastRemote(),
      localNames: () => {
        const names = new Map<string, string>();
        for (const plugin of loadedPlugins().list()) {
          names.set(plugin.id, plugin.manifest.name);
        }
        return names;
      },
    },

    desktop: {
      applyProxy: (link) => applyElectronProxyConfig(link as never),
      deviceName: defaultDeviceName,
      connectionOrigin: () => desktopConnectionOrigin(),
    },

    alerts: {
      send: async (alert) => {
        await sendCoreAlert({
          title: alert.title,
          body: alert.body,
          severity: alert.severity,
          category: alert.category,
          dedupeKey: alert.dedupeKey,
          audience: "admins",
          link: alert.link,
        } as never);
      },
    },
  };
}
