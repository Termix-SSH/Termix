/**
 * The plain context a built-in feature gets. The same code paths as a
 * plugin's ctx, without capability checks, call audits or error budgets:
 * a feature is part of core.
 */

import { pluginLogger } from "../utils/logger.js";
import { getDb } from "../database/db/index.js";
import {
  needsExplicitPersist,
  resolveDatabaseDialect,
} from "../database/db/dialect.js";
import { registerTable } from "../plugins/data.js";
import { createPluginRouter, unregisterPluginHttp } from "../plugins/http.js";
import {
  registerPluginWsRoute,
  registerPluginWsUpgrade,
} from "../plugins/ws.js";
import * as pluginSettings from "../plugins/settings.js";
import * as serviceRegistry from "../plugins/service-registry.js";
import { resolvePermission } from "../plugins/rbac.js";
import { resolveAudience } from "../plugins/ctx-notify.js";
import { activeNotifyHub } from "../plugins/notify-hub.js";
import type { PluginHandle } from "../plugins/ctx.js";
import type { PluginManifest } from "../plugins/manifest.js";
import type { FeatureContext } from "./types.js";

export function createFeatureContext(
  manifest: PluginManifest,
  handle: PluginHandle,
): FeatureContext {
  const id = manifest.id;
  const logContext = { operation: `feature:${id}` };
  const bag = handle.bag;

  return {
    id,
    manifest,

    log: {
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
    },

    db: {
      define: (definition) => registerTable(id, definition) as never,
      client: () => getDb() as never,
      persist: async (options) => {
        if (!needsExplicitPersist(resolveDatabaseDialect())) return;
        const { DatabaseSaveTrigger } =
          await import("../utils/database-save-trigger.js");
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
      get: (key) =>
        pluginSettings.getSetting(manifest, "admin", null, key) as never,
      set: async (key, value) => {
        const error = await pluginSettings.setSetting(
          manifest,
          "admin",
          null,
          key,
          value,
        );
        if (error) throw new Error(error);
      },
      onChange: (key, listener) => {
        const unsubscribe = pluginSettings.onSettingsChange(id, key, listener);
        bag.add(unsubscribe, `settings listener for "${key}"`);
        return unsubscribe;
      },
    },

    permissions: {
      has: async (userId, permission) => {
        if (!userId) return false;
        const { PermissionManager } =
          await import("../utils/permission-manager.js");
        return PermissionManager.getInstance().hasPermission(
          userId,
          resolvePermission(manifest, permission),
        );
      },
    },

    notify: {
      send: async (notification) => {
        const recipients = await resolveAudience(notification.audience);
        const hub = await activeNotifyHub();
        if (!hub || recipients.length === 0) {
          return { recipients: 0, delivered: 0, failures: [] };
        }
        return hub.deliver({ source: id, recipients, notification });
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
    },

    disposables: {
      add: (dispose, label) => {
        bag.add(dispose, label ?? `${id} resource`);
      },
    },

    pluginWasOff: {
      get: async () => (await import("./prior-state.js")).pluginWasOff(id),
      clear: async () =>
        (await import("./prior-state.js")).clearPluginWasOff(id),
    },
  };
}
