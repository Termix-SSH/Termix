/**
 * Core's services for a built-in feature. The same core functions a plugin's
 * ctx ends in, without its capability checks and error budgets: a feature is
 * part of core.
 */

import { hostValuesFor } from "../hosts/defaults/personal.js";
import type { RequestHandler } from "express";
import { pluginLogger } from "../logging/logger.js";
import { isElectronIpcAvailable } from "../utils/electron-ipc-bridge.js";
import { getDb } from "../database/db/index.js";
import {
  needsExplicitPersist,
  resolveDatabaseDialect,
} from "../database/db/dialect.js";
import { registerTable } from "../plugins/data.js";
import {
  createPluginRouter,
  createRbacMiddleware,
  unregisterPluginHttp,
} from "../plugins/http.js";
import {
  registerPluginWsRoute,
  registerPluginWsUpgrade,
} from "../plugins/ws.js";
import * as serviceRegistry from "../plugins/service-registry.js";
import { getActor } from "../plugins/actor.js";
import { createAuditCall, recordOwnAudit } from "../plugins/audit-calls.js";
import {
  createOwnKv,
  createOwnSecrets,
  createOwnSettings,
  getOwnService,
  hasOwnPermission,
  usersWithOwnPermission,
  nameUser,
  ownDataDir,
  runAsUser,
} from "../plugins/own-api.js";
import { createDesktopLocal } from "../plugins/ctx-desktop-local.js";
import { pluginEvents } from "../plugins/events.js";
import { hostStatus } from "../plugins/host-status-provider.js";
import * as registry from "../plugins/registry.js";
import { getAllHostSettings } from "../plugins/settings.js";
import { createPluginSchedule } from "../plugins/schedule.js";
import { savedSchedules } from "../schedule/saved-schedules.js";
import { registerEntity } from "../plugins/sync-registry.js";
import { createOwnActions } from "../operations/own-actions.js";
import {
  resolveCredentialLogin,
  resolveSessionLogin,
} from "../hosts/protocol-auth/session-login.js";
import {
  checkHostAccess,
  filterVisibleHosts,
  getVisibleHost,
  listVisibleHosts,
  recordHostActivity,
  trackHostSession,
  visibleHostStatus,
  visibleProbeTargets,
} from "../hosts/visible-hosts.js";
import { provideConnectPolicy } from "../hosts/connect-policy.js";
import { registerSecretResolver } from "../hosts/connect/secret-resolver-registry.js";
import { createHostWrites } from "../hosts/host-writes.js";
import { createHostTransfer } from "../hosts/import/host-transfer.js";
import { provideHostLocks } from "../hosts/locks.js";
import { provideActivity } from "../plugins/activity-provider.js";
import { registerNotifyHub } from "../plugins/notify-hub.js";
import { sealForPlugin, unsealForPlugin } from "../plugins/plugin-seal.js";
import { createSyncHost } from "../sync/host.js";
import { provideSync } from "../sync/provider.js";
import { outboundRequest } from "../network/outbound-request.js";
import { createFeatureAuth } from "./auth.js";
import { createFeatureSsh } from "./ssh.js";
import {
  describeNotification,
  sendNotification,
} from "../plugins/ctx-notify.js";
import { grantPageView } from "../plugins/web-view-grants.js";
import type { PluginHandle } from "../plugins/ctx.js";
import type { PluginManifest } from "../plugins/manifest.js";
import type { FeatureContext, FeatureLog } from "./types.js";

export function createFeatureContext(
  manifest: PluginManifest,
  handle: PluginHandle,
): FeatureContext {
  const id = manifest.id;
  const logContext = { operation: `feature:${id}` };
  const bag = handle.bag;
  const audit = createAuditCall(manifest);
  const owner = { id, audit };
  const log: FeatureLog = {
    debug: (message) => pluginLogger.debug(message, logContext),
    info: (message) => pluginLogger.info(message, logContext),
    warn: (message) => pluginLogger.warn(message, logContext),
    error: (message, error) =>
      pluginLogger.error(
        message,
        error instanceof Error
          ? error
          : error === undefined
            ? undefined
            : new Error(String(error)),
        logContext,
      ),
  };

  const disposables: FeatureContext["disposables"] = {
    add: (dispose, label) => {
      bag.add(dispose, label ?? `${id} resource`);
    },
  };
  let syncHost: FeatureContext["sync"]["host"] | undefined;

  return {
    id,
    manifest,

    log,

    db: {
      define: (definition) => registerTable(id, definition) as never,
      client: getDb,
      persist: async (options) => {
        if (!needsExplicitPersist(resolveDatabaseDialect())) return;
        const { DatabaseSaveTrigger } =
          await import("../database/database-save-trigger.js");
        if (options?.lazy) {
          DatabaseSaveTrigger.triggerSave(`feature_${id}_write`);
          return;
        }
        await DatabaseSaveTrigger.forceSave(`feature_${id}_write`);
      },
      get dialect() {
        return resolveDatabaseDialect();
      },
    },

    http: {
      router: (options) => {
        const router = createPluginRouter({ manifest, options, builtIn: true });
        bag.add(() => unregisterPluginHttp(id), `HTTP router for ${id}`);
        return router;
      },
    },

    ws: {
      route: (path, handler, options) => {
        const dispose = registerPluginWsRoute(
          id,
          path,
          handler,
          manifest.capabilities,
          options,
          "builtin",
        );
        bag.add(dispose, `WebSocket route "${path}"`);
      },
      upgrade: (path, handler, options) => {
        const dispose = registerPluginWsUpgrade(
          id,
          path,
          handler,
          manifest.capabilities,
          options,
          "builtin",
        );
        bag.add(dispose, `WebSocket upgrade "${path}"`);
      },
    },

    settings: {
      ...createOwnSettings(manifest, bag),
      getAllForHosts: (hostIds) => getAllHostSettings(manifest, hostIds),
      hostValuesFor: (userId, hostId) =>
        hostValuesFor(manifest, userId, hostId),
    },

    permissions: {
      has: (userId, permission) =>
        hasOwnPermission(manifest, userId, permission),
      usersWith: (permission) => usersWithOwnPermission(manifest, permission),
    },

    rbac: {
      has: (permission) => hasOwnPermission(manifest, getActor(), permission),
      hasFor: (userId, permission) =>
        hasOwnPermission(manifest, userId, permission),
      require: (permission) =>
        createRbacMiddleware(manifest, permission) as unknown as RequestHandler,
    },

    kv: createOwnKv(id),
    files: { dataDir: () => ownDataDir(id) },
    secrets: {
      ...createOwnSecrets(id),
      seal: (value) => sealForPlugin(id, value),
      unseal: (sealed) => unsealForPlugin(id, sealed),
    },

    events: {
      emit: (topic, payload) => pluginEvents.emit(topic, payload),
      on: (topic, listener) => {
        const unsubscribe = pluginEvents.on(topic, listener);
        bag.add(unsubscribe, `event listener for "${topic}"`);
        return unsubscribe;
      },
    },

    hosts: {
      list: listVisibleHosts,
      get: getVisibleHost,
      checkAccess: checkHostAccess,
      withAccess: filterVisibleHosts,
      trackSession: trackHostSession,
      recordActivity: recordHostActivity,
      probeTargets: visibleProbeTargets,
      ...createHostWrites(owner),
      ...createHostTransfer(owner),
      locks: {
        provide: (provider) => {
          bag.add(
            provideHostLocks(id, manifest.name, provider),
            "host lock provider",
          );
        },
      },
      connectPolicy: {
        provide: (provider) => {
          bag.add(provideConnectPolicy(id, provider), "connect policy");
        },
      },
      activity: {
        provide: (provider) => {
          bag.add(provideActivity(id, provider), "activity provider");
        },
      },
      status: {
        ...visibleHostStatus,
        registerPort: (connectionType, resolve) => {
          const unregister = hostStatus.registerPort(connectionType, resolve);
          bag.add(unregister, `status port for ${connectionType}`);
          return unregister;
        },
      },
    },

    ssh: createFeatureSsh(id, bag, audit),

    credentials: {
      resolveHostProtocol: (hostId, protocol) =>
        resolveSessionLogin(owner, hostId, protocol),
      resolveLogin: (credentialId) =>
        resolveCredentialLogin(owner, credentialId),
      registerSecretResolver: (scheme, resolve, options) => {
        const dispose = registerSecretResolver(
          scheme,
          { pluginId: id, pluginName: manifest.name },
          async (userId, reference) => {
            const details = `secret reference for ${userId}`;
            try {
              const value = await resolve(userId, reference);
              await audit("secret_resolve", details, { success: true });
              return value;
            } catch (error) {
              await audit("secret_resolve", details, {
                success: false,
                errorMessage:
                  error instanceof Error ? error.message : String(error),
              });
              throw error;
            }
          },
          options,
        );
        bag.add(dispose, `secret scheme "${scheme}"`);
      },
    },

    auth: createFeatureAuth({ id, manifest, disposables }),
    fetch: outboundRequest,

    schedule: {
      ...createPluginSchedule(bag, (message, error) =>
        log.error(message, error),
      ),
      saved: (name, options) => {
        const { schedule, stop } = savedSchedules.register(
          `${id}.${name}`,
          options,
        );
        bag.add(stop, `saved schedule "${name}"`);
        return schedule;
      },
    },

    operations: createOwnActions(manifest, bag),

    sync: {
      registerEntity: (entity, options) => {
        bag.add(
          registerEntity(id, entity, options),
          `sync entity ${entity.type}`,
        );
      },
      provide: (provider) => {
        bag.add(provideSync(id, provider), "sync provider");
      },
      // Only Sync asks for it, and it reaches a lot of core.
      get host() {
        return (syncHost ??= createSyncHost());
      },
    },

    desktop: {
      available: isElectronIpcAvailable,
      local: createDesktopLocal({ id, bag, audit }),
      grantView: async (request) => {
        const granted = await grantPageView(id, request);
        await audit("desktop_grant_view", "let its page show a web page", {
          success: true,
        });
        return granted;
      },
    },

    audit: { record: (entry) => recordOwnAudit(manifest, entry) },

    registry: {
      provide: (key, value) => {
        registry.provide(key, value);
        bag.add(
          () => void registry.revoke(key, value),
          `registry key "${key}"`,
        );
      },
    },

    asUser: (userId, fn) => runAsUser(owner, userId, fn),
    currentActor: getActor,

    notify: {
      send: async (notification) => {
        const result = await sendNotification(id, notification);
        await audit("notify_send", describeNotification(id, notification), {
          success: true,
        });
        return result;
      },
      serve: (hub) => {
        bag.add(
          registerNotifyHub({
            pluginId: id,
            declared: manifest.capabilities,
            hub,
          }),
          "alert hub",
        );
      },
    },

    services: {
      provide: (service, implementation, options) => {
        const entry = manifest.provides?.find(
          (candidate) => candidate.service === service,
        );
        if (!entry) {
          throw new Error(
            `Feature ${id} cannot provide "${service}": its manifest does not list it`,
          );
        }
        const registration = serviceRegistry.provideService({
          service,
          name: options?.name ?? "",
          version: entry.version,
          permission: entry.permission,
          pluginId: id,
          pluginName: manifest.name,
          implementation: implementation as Record<string, unknown>,
        });
        handle.providedServices.push(registration);
        bag.add(
          () => void serviceRegistry.revokeService(service, registration),
          `service "${service}"`,
        );
      },
      get: (service, options) =>
        getOwnService(id, service, options, (userId, via) =>
          nameUser(owner, userId, via),
        ),
      providers: serviceRegistry.listProviderNames,
    },

    disposables,

    pluginWasOff: {
      get: async () => (await import("./prior-state.js")).pluginWasOff(id),
      clear: async () =>
        (await import("./prior-state.js")).clearPluginWasOff(id),
    },
  };
}
