import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import { getActor } from "./actor.js";
import type { createAuditCall } from "./audit-calls.js";
import { guarded } from "./ctx-guard.js";
import type { DisposableBag } from "./disposables.js";
import {
  checkPermission,
  createOwnSecrets,
  getOwnService,
  assertActiveUser,
  nameUser,
} from "./own-api.js";
import { assertCapability } from "./permissions.js";
import * as registry from "./registry.js";
import * as secretRegistry from "./secret-registry.js";
import type { SecretRegistration } from "./secret-registry.js";
import * as serviceRegistry from "./service-registry.js";

/** What plugins hand each other: registry values, services and secrets. */
export function createPluginSharing({
  manifest,
  bag,
  audit,
}: {
  manifest: PluginManifest;
  bag: DisposableBag;
  audit: ReturnType<typeof createAuditCall>;
}): Pick<PluginContext, "registry" | "services" | "secrets"> {
  const { id: pluginId, capabilities: declared } = manifest;
  const ownSecrets = createOwnSecrets(pluginId);
  const offered = new Map<string, SecretRegistration>();

  // A user named by the plugin instead of the ambient actor. The same thing
  // as ctx.asUser, so it takes the same checks and gets the same audit.
  const namedUser = async (
    userId: string | undefined,
    via: string,
  ): Promise<string | undefined> => {
    if (userId && userId !== getActor()) {
      await assertCapability(pluginId, "users:impersonate", declared);
      await assertActiveUser(pluginId, userId);
    }
    return nameUser({ id: pluginId, audit }, userId, via);
  };

  return {
    registry: {
      // Keys are namespaced by plugin id, so one plugin cannot replace or
      // remove what another provides. Anyone may consume.
      provide: (key, value) => {
        assertOwnRegistryKey(pluginId, key);
        registry.provide(key, value);
        bag.add(
          () => void registry.revoke(key, value),
          `registry key "${key}"`,
        );
      },
      consume: async (key) => registry.consume(key),
      revoke: ((key: string, value?: unknown) => {
        assertOwnRegistryKey(pluginId, key);
        return registry.revoke(key, value);
      }) as unknown as PluginContext["registry"]["revoke"],
    },

    services: {
      provide: (service, implementation, options) => {
        // Declared AND provided: a plugin cannot publish a service its
        // manifest never mentioned.
        const entry = manifest.provides?.find(
          (candidate) => candidate.service === service,
        );
        if (!entry) {
          throw new Error(
            `Plugin ${pluginId} cannot provide service "${service}": it is not declared in the manifest's provides array`,
          );
        }
        const name = options?.name ?? "";
        if (entry.names ? !entry.names.includes(name) : name !== "") {
          throw new Error(
            `Plugin ${pluginId} cannot provide service "${service}" as "${name}": the manifest's provides[].names does not list it`,
          );
        }

        const registration = serviceRegistry.provideService({
          service,
          name,
          version: entry.version,
          permission: entry.permission,
          pluginId,
          pluginName: manifest.name,
          implementation: implementation as Record<string, unknown>,
        });
        bag.add(
          () => void serviceRegistry.revokeService(service, registration),
          `service "${service}"`,
        );
      },

      get: (service, options) => {
        // Declared, like getShared: a plugin reaches only the services its
        // manifest names in requires, or its own.
        const known =
          manifest.requires?.some((entry) => entry.service === service) ||
          manifest.provides?.some((entry) => entry.service === service);
        if (!known) {
          throw new Error(
            `Plugin ${pluginId} cannot use service "${service}": it is not declared in the manifest's requires array`,
          );
        }
        return getOwnService(pluginId, service, options, namedUser);
      },

      providers: ((service: string) =>
        serviceRegistry.listProviderNames(
          service,
        )) as unknown as PluginContext["services"]["providers"],
    },

    secrets: {
      get: async (key) => {
        await assertCapability(pluginId, "secrets:own", declared);
        return ownSecrets.get(key);
      },

      set: guarded(manifest, "secrets:own", ownSecrets.set, {
        action: "secret_set",
        details: () => "stored a secret",
      }),

      delete: guarded(manifest, "secrets:own", ownSecrets.delete, {
        action: "secret_delete",
        details: () => "deleted a secret",
      }),

      // Sealed for this plugin only: another plugin can't open it, and it
      // never passes as one of core's own sealed values.
      seal: async (value) => {
        await assertCapability(pluginId, "secrets:own", declared);
        const { sealForPlugin } = await import("./plugin-seal.js");
        return sealForPlugin(pluginId, value);
      },

      unseal: async (sealed) => {
        await assertCapability(pluginId, "secrets:own", declared);
        const { unsealForPlugin } = await import("./plugin-seal.js");
        return unsealForPlugin(pluginId, sealed);
      },

      offer: (key, resolve) => {
        const entry = manifest.providesSecret?.find(
          (candidate) => candidate.key === key,
        );
        if (!entry) {
          throw new Error(
            `Plugin ${pluginId} cannot offer secret "${key}": it is not declared in the manifest's providesSecret array`,
          );
        }

        const registration = secretRegistry.offerSecret({
          pluginId,
          pluginName: manifest.name,
          key,
          permission: entry.permission,
          resolve,
        });
        offered.set(key, registration);
        bag.add(
          () => void secretRegistry.withdrawSecret(pluginId, key, registration),
          `secret "${key}"`,
        );
      },

      withdraw: ((key: string) => {
        const registration = offered.get(key);
        offered.delete(key);
        return secretRegistry.withdrawSecret(pluginId, key, registration);
      }) as unknown as PluginContext["secrets"]["withdraw"],

      getShared: (providerPluginId, key, options) =>
        secretRegistry.readSharedSecret(manifest, providerPluginId, key, {
          resolveUserId: () =>
            namedUser(options?.userId, `shared secret ${providerPluginId}`),
          hasPermission: checkPermission,
          audit: (entry) => writeSecretAudit(entry),
        }),
    },
  };
}

function assertOwnRegistryKey(pluginId: string, key: string): void {
  if (typeof key !== "string" || !key.startsWith(`${pluginId}.`)) {
    throw new Error(
      `Plugin ${pluginId} may only use registry keys under "${pluginId}.", not "${key}"`,
    );
  }
}

/**
 * Records that a secret was borrowed, never what it was. `resolved` is the
 * only thing said about the value: whether one came back at all.
 */
async function writeSecretAudit(
  entry: secretRegistry.SecretAuditEntry,
): Promise<void> {
  try {
    const { logAudit } = await import("../audit/audit-logger.js");
    await logAudit({
      userId: entry.userId,
      username: `plugin:${entry.consumerPluginId}`,
      action: "plugin_secret_shared_read",
      resourceType: "plugin",
      resourceId: entry.providerPluginId,
      resourceName: entry.providerPluginName,
      details: `${entry.consumerPluginId} read shared secret "${entry.providerPluginId}:${entry.key}" (resolved: ${entry.resolved})`,
      success: entry.success,
      errorMessage: entry.errorMessage,
    });
  } catch {
    // Auditing must never break the caller.
  }
}
