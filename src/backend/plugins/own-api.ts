/**
 * What a plugin or a built-in feature does with its own things: its key value
 * store, sealed secrets, settings, permissions, and running as a user.
 *
 * Nothing here checks a capability. A built-in feature is part of core and
 * uses it as it is; ctx.ts puts the checks for a real plugin around it.
 */

import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import type { PluginSettings } from "@termix-ssh/plugin-sdk/backend";
import type { AuditCall } from "./audit-calls.js";
import type { DisposableBag } from "./disposables.js";
import { actingUser, getActor, runAsActor } from "./actor.js";
import { resolvePermission } from "./rbac.js";
import * as pluginSettings from "./settings.js";
import * as serviceRegistry from "./service-registry.js";

/** Caps mirroring what the old worker boundary enforced. */
const MAX_KV_KEY_LENGTH = 128;
const MAX_KV_VALUE_BYTES = 256 * 1024;

/**
 * How many keys one owner may hold.
 *
 * The value cap alone bounds a single row, not the table: a plugin writing
 * unique keys in a loop could still fill the database. Configurable because
 * the right ceiling depends on the install, not on the plugin.
 */
const DEFAULT_MAX_KV_KEYS = 10_000;

function maxKvKeys(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.PLUGIN_MAX_KV_KEYS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_MAX_KV_KEYS;
}

function assertKvKey(key: string): void {
  if (typeof key !== "string" || key.length === 0) {
    throw new Error("ctx.kv keys must be non-empty strings");
  }
  if (key.length > MAX_KV_KEY_LENGTH) {
    throw new Error(
      `ctx.kv keys must be at most ${MAX_KV_KEY_LENGTH} characters`,
    );
  }
}

export function createOwnKv(id: string) {
  const storage = async () => {
    const { createCurrentPluginStorageRepository } =
      await import("../database/repositories/factory.js");
    return createCurrentPluginStorageRepository();
  };
  return {
    get: async (key: string): Promise<unknown> => {
      const raw = await (await storage()).get(id, key);
      if (raw === null) return null;
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        return null;
      }
    },

    set: async (key: string, value: unknown): Promise<void> => {
      assertKvKey(key);
      const serialized = JSON.stringify(value ?? null);
      if (Buffer.byteLength(serialized, "utf8") > MAX_KV_VALUE_BYTES) {
        throw new Error(
          `Value for "${key}" exceeds the ${MAX_KV_VALUE_BYTES} byte limit for ctx.kv`,
        );
      }
      const repository = await storage();

      // Only a new key can grow the table, so an overwrite is never blocked
      // by a full one. Checked before the write, not after.
      const existing = await repository.get(id, key);
      if (existing === null) {
        const limit = maxKvKeys();
        if ((await repository.countKeys(id)) >= limit) {
          throw new Error(
            `Plugin "${id}" has reached the ${limit} key limit for ctx.kv`,
          );
        }
      }

      await repository.set(id, key, serialized);
    },

    delete: async (key: string) => (await storage()).delete(id, key),
    list: async () => (await storage()).listKeys(id),
  };
}

/** The owner's folder in the data dir, made on first use. */
export async function ownDataDir(id: string): Promise<string> {
  const fs = await import("node:fs/promises");
  const { getPluginDataDir } = await import("./paths.js");
  const dir = getPluginDataDir(id);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

/**
 * Sealed values of the acting user. The rows live in plugin_settings under
 * the "secret" scope, one per user, so they go with the user and with the
 * owner.
 */
export function createOwnSecrets(id: string) {
  const settings = async () => {
    const { createCurrentPluginSettingsRepository } =
      await import("../database/repositories/factory.js");
    return createCurrentPluginSettingsRepository();
  };
  const secretOwner = (): string => {
    const actor = actingUser("ctx.secrets");
    return actor;
  };
  const remove = async (key: string): Promise<void> => {
    await (await settings()).delete(id, "secret", secretOwner(), key);
  };
  return {
    get: async (key: string): Promise<string | null> => {
      const row = await (
        await settings()
      ).get(id, "secret", secretOwner(), key);
      if (!row?.value) return null;
      const { decryptSystemSecret } =
        await import("../crypto/system-secret-crypto.js");
      return decryptSystemSecret(JSON.parse(row.value) as string);
    },

    set: async (key: string, value: string | null): Promise<void> => {
      if (value === null || value === "") return remove(key);
      const owner = secretOwner();
      const { encryptSystemSecret } =
        await import("../crypto/system-secret-crypto.js");
      await (
        await settings()
      ).set(
        id,
        "secret",
        owner,
        key,
        JSON.stringify(await encryptSystemSecret(value)),
        true,
      );
    },

    delete: remove,
  };
}

/**
 * Reading and writing the owner's own settings. Ungated for plugins too: the
 * manifest already declares every field. readCore, which reaches outside the
 * owner's namespace, is not here.
 */
export function createOwnSettings(
  manifest: PluginManifest,
  bag: DisposableBag,
): Omit<PluginSettings, "readCore"> {
  const id = manifest.id;
  const write = async (
    scope: "admin" | "user" | "host",
    scopeId: string | number | null,
    key: string,
    value: unknown,
  ) => {
    const error = await pluginSettings.setSetting(
      manifest,
      scope,
      scopeId,
      key,
      value,
    );
    if (error) throw new Error(error);
  };
  return {
    get: (key) =>
      pluginSettings.getSetting(manifest, "admin", null, key) as never,
    set: (key, value) => write("admin", null, key, value),

    getUser: (userId, key) =>
      pluginSettings.getSetting(manifest, "user", userId, key) as never,
    setUser: (userId, key, value) => write("user", userId, key, value),

    getHost: (hostId, key) =>
      pluginSettings.getSetting(manifest, "host", hostId, key) as never,
    getHostFor: async (hostId, userId, key) => {
      const { personalHostValue } =
        await import("../hosts/defaults/personal.js");
      const personal = await personalHostValue(
        manifest,
        Number(hostId),
        userId,
        key,
      );
      return (
        personal.applies
          ? personal.value
          : await pluginSettings.getSetting(manifest, "host", hostId, key)
      ) as never;
    },
    getHostDefault: async (userId, key) => {
      const { userHostDefault } = await import("../hosts/defaults/personal.js");
      return (await userHostDefault(manifest, userId, key)) as never;
    },
    setHost: async (hostId, key, value, options) => {
      const { changeHostOverrides } =
        await import("../hosts/defaults/overrides.js");
      if (options?.inherit) {
        if (!pluginSettings.findField(manifest, "host", key)) {
          throw new Error(
            `"${key}" is not a host setting this plugin declares`,
          );
        }
        await changeHostOverrides([Number(hostId)], { inherit: [[id, key]] });
        return;
      }
      await write("host", hostId, key, value);
      await changeHostOverrides([Number(hostId)], { own: [[id, key]] });
    },

    listHostValues: (key) =>
      pluginSettings.listHostValues(manifest, key) as never,

    getAll: (scope, scopeId) =>
      pluginSettings.getAllSettings(manifest, scope, scopeId ?? null),

    onChange: (key, listener) => {
      const unsubscribe = pluginSettings.onSettingsChange(id, key, listener);
      bag.add(unsubscribe, `settings listener for "${key}"`);
      return unsubscribe;
    },

    onValidate: (scope, validator) => {
      const unsubscribe = pluginSettings.onSettingsValidate(
        id,
        scope,
        validator,
      );
      bag.add(unsubscribe, `settings validator for ${scope}`);
      return unsubscribe;
    },
  };
}

export async function checkPermission(
  userId: string,
  permission: string,
): Promise<boolean> {
  const { PermissionManager } = await import("../rbac/permission-manager.js");
  return PermissionManager.getInstance().hasPermission(userId, permission);
}

/**
 * A short name takes the owner's prefix; another id or a core group is used
 * as given, so a check can name someone else's permission.
 */
export async function hasOwnPermission(
  manifest: PluginManifest,
  userId: string | null | undefined,
  permission: string,
): Promise<boolean> {
  if (typeof userId !== "string" || userId.length === 0) return false;
  return checkPermission(userId, resolvePermission(manifest, permission));
}

/** Every account the permission is granted to. */
export async function usersWithOwnPermission(
  manifest: PluginManifest,
  permission: string,
): Promise<Set<string>> {
  const { PermissionManager } = await import("../rbac/permission-manager.js");
  return PermissionManager.getInstance().usersWithPermission(
    resolvePermission(manifest, permission),
  );
}

/** Nothing runs as an account that is turned off or gone. */
export async function assertActiveUser(
  pluginId: string,
  userId: string,
): Promise<void> {
  const { createCurrentUserRepository } =
    await import("../database/repositories/factory.js");
  const user = await createCurrentUserRepository().findById(userId);
  if (!user || user.disabledAt) {
    throw new Error(
      `Plugin ${pluginId} can't run work as ${userId}: the account is turned off or gone`,
    );
  }
}

/**
 * Runs fn as a named user. The same user keeps the session and scopes they
 * came with; a switch is audited.
 */
export async function runAsUser<T>(
  owner: { id: string; audit: AuditCall },
  userId: string,
  fn: () => Promise<T> | T,
  beforeSwitch?: () => Promise<void>,
): Promise<T> {
  if (typeof userId !== "string" || userId.length === 0) {
    throw new Error(`Plugin ${owner.id} called ctx.asUser without a user id`);
  }
  if (getActor() === userId) return fn();
  await beforeSwitch?.();
  await assertActiveUser(owner.id, userId);
  await owner.audit("as_user", `${owner.id} ran background work as ${userId}`, {
    success: true,
  });
  return runAsActor(userId, "asUser", () => Promise.resolve(fn()));
}

/**
 * The actor, or a user named instead of it. Naming another user is the same
 * thing as asUser, so it gets the same audit line.
 */
export function nameUser(
  owner: { id: string; audit: AuditCall },
  userId: string | undefined,
  via: string,
): string | undefined {
  if (!userId) return getActor();
  if (userId !== getActor()) {
    void owner.audit(
      "as_user",
      `${owner.id} acted as ${userId} through ${via}`,
      {
        success: true,
      },
    );
  }
  return userId;
}

/** A service someone else provides. Calls run as the actor or options.userId. */
export function getOwnService<T extends object>(
  consumerId: string,
  service: string,
  options: { userId?: string; provider?: string } | undefined,
  named: (
    userId: string | undefined,
    via: string,
  ) => string | undefined | Promise<string | undefined>,
): T {
  return serviceRegistry.createServiceHandle<T>(
    service,
    consumerId,
    {
      resolveUserId: () => named(options?.userId, `service ${service}`),
      nameUser: (userId) => named(userId, `service ${service}`),
      hasPermission: checkPermission,
      audit: writeServiceAudit,
    },
    options?.provider ?? "",
  );
}

/** Attribution comes from the runtime; details only record the call shape. */
async function writeServiceAudit(
  entry: serviceRegistry.ServiceAuditEntry,
): Promise<void> {
  try {
    const { logAudit } = await import("../audit/audit-logger.js");
    await logAudit({
      userId: entry.userId,
      username: `plugin:${entry.consumerPluginId}`,
      action: `plugin_service_${entry.registration.service.replace(/\./g, "_")}_${entry.method}`,
      resourceType: "plugin",
      resourceId: entry.registration.pluginId,
      resourceName: entry.registration.pluginName,
      details: `${entry.consumerPluginId} called ${entry.registration.service}.${entry.method}`,
      success: entry.success,
      errorMessage: entry.errorMessage,
    });
  } catch {
    // Auditing must never break the caller.
  }
}
