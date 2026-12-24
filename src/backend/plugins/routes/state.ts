// Turning plugins on and off, grants and their data.

import type { AuthenticatedRequest } from "../../../types/index.js";
import { type Request, type Response, type Router } from "express";
import { databaseLogger } from "../../logging/logger.js";
import {
  createCurrentPluginPermissionGrantRepository,
  createCurrentPluginRepository,
} from "../../database/repositories/factory.js";
import { getPluginRuntime } from "../index.js";
import { mayRunInSafeMode } from "../safe-mode.js";
import { invalidatePluginPermissionCache } from "../permissions.js";
import { isLinkedDesktop } from "../manage.js";
import { holdIfNeeded, needsHold } from "../../auth/admin-holds.js";
import {
  authenticateJWT,
  requireManagePlugins,
  isManagedByLinkedServer,
  SIGN_IN_CAPABILITIES,
  declaredCapabilities,
  pluginName,
  auditPluginAction,
  sendManageError,
  readCapabilities,
  readVersion,
} from "./shared.js";

export function registerStateRoutes(router: Router): void {
  /**
   * @openapi
   * /plugins/{id}/state:
   *   patch:
   *     summary: Enable or disable a plugin
   *     description: Persists the new state and starts or stops the plugin immediately. Disabling releases everything the plugin owns, including any port it was listening on. Enabling also starts any installed hard dependency that is off, and disabling also stops the running plugins that depend on it. With dryRun nothing changes and the response lists what would. On a linked desktop, locally managed plugins require version and capabilities matching the reviewed manifest when enabling.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: dryRun
   *         schema:
   *           type: boolean
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               enabled:
   *                 type: boolean
   *               version:
   *                 type: string
   *               capabilities:
   *                 type: array
   *                 items:
   *                   type: string
   *     responses:
   *       200:
   *         description: The plugin's new state.
   *       400:
   *         description: Invalid request body.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       404:
   *         description: No such plugin.
   *       409:
   *         description: This desktop is linked to a server, which decides whether the plugin runs (it may only turn a plugin off for itself, and back on), or safe mode is on and the plugin is not a layout or theme.
   */
  router.patch(
    "/:id/state",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      const { enabled } = req.body ?? {};

      if (typeof enabled !== "boolean") {
        res.status(400).json({ error: "enabled must be a boolean" });
        return;
      }

      try {
        const record = await createCurrentPluginRepository().findById(pluginId);
        if (!record) {
          res.status(404).json({ error: "Plugin not found" });
          return;
        }

        const { planStateChange, setPluginState } =
          await import("../manage.js");

        // A linked desktop runs what its server runs, but may turn a plugin
        // off for itself only. Sync then leaves it off here.
        if (await isManagedByLinkedServer(pluginId)) {
          const device = await import("../../sync/client/device-plugins.js");
          const loaded = getPluginRuntime().loader.get(pluginId);
          const offHere = await device.isDeviceOffPlugin(pluginId);
          const allowed = enabled
            ? offHere
            : !!loaded && device.mayTurnOffOnDevice(loaded.manifest);
          if (!allowed) {
            res.status(409).json({
              error: "Managed by the linked server",
              code: "MANAGED_BY_SERVER",
            });
            return;
          }
          if (req.query.dryRun === "1" || req.query.dryRun === "true") {
            res.json({
              id: pluginId,
              enabled,
              ...(await planStateChange(pluginId, enabled)),
            });
            return;
          }
          const result = await setPluginState(pluginId, enabled);
          await device.setDeviceOffPlugins(
            enabled ? [pluginId] : [pluginId, ...result.disable],
            !enabled,
          );
          await auditPluginAction(
            req,
            enabled ? "enable_plugin" : "disable_plugin",
            pluginId,
            { enable: result.enable, disable: result.disable, device: true },
          );
          res.json(result);
          return;
        }

        const isDryRun =
          req.query.dryRun === "1" || req.query.dryRun === "true";
        // What it brings along counts too: dependencies start with it, and
        // the plugins that need it stop with it.
        const change = await planStateChange(pluginId, enabled);
        const { loader } = getPluginRuntime();
        const declared = [
          ...declaredCapabilities(record.manifestJson),
          ...[...change.enable, ...change.disable].flatMap(
            (id) => loader.get(id)?.manifest.capabilities ?? [],
          ),
        ];
        const heldReason = enabled
          ? needsHold(declared).length > 0
          : declared.some((capability) =>
              SIGN_IN_CAPABILITIES.includes(capability),
            );
        if (
          !isDryRun &&
          heldReason &&
          (await holdIfNeeded(req, res, {
            kind: enabled ? "plugin_enable" : "plugin_disable",
            payload: { pluginId },
            summary: `${enabled ? "turn on" : "turn off"} the plugin ${pluginName(record.manifestJson, pluginId)}`,
            requesterId: (req as AuthenticatedRequest).userId as string,
          }))
        ) {
          return;
        }

        if (isDryRun) {
          res.json({ id: pluginId, enabled, ...change });
          return;
        }

        let result;
        if (enabled && (await isLinkedDesktop())) {
          const version = readVersion(req.body);
          const capabilities = readCapabilities(req.body);
          if (version === null || capabilities === null) {
            res
              .status(400)
              .json({ error: "Invalid plugin version or capabilities" });
            return;
          }
          const { enablePluginWithConsent } = await import("../manage.js");
          result = await enablePluginWithConsent(pluginId, {
            version,
            capabilities,
            userId: (req as AuthenticatedRequest).userId as string,
          });
        } else {
          result = await setPluginState(pluginId, enabled);
        }
        await auditPluginAction(
          req,
          enabled ? "enable_plugin" : "disable_plugin",
          pluginId,
          {
            enable: result.enable,
            disable: result.disable,
          },
        );

        databaseLogger.info(
          `Plugin ${pluginId} ${enabled ? "enabled" : "disabled"}`,
          { operation: "plugin_state_change", pluginId },
        );

        res.json({ id: pluginId, enabled, ...result });
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to change plugin state",
          "plugin_state_change",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/retry:
   *   post:
   *     summary: Start a plugin again after it failed
   *     description: >
   *       Clears the plugin's error budget and activates it. Use after fixing
   *       whatever made it fail, such as installing a missing dependency or
   *       freeing a port it needs.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The plugin's state after the attempt.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       404:
   *         description: No such plugin, or it is not on disk.
   *       409:
   *         description: >
   *           The plugin is off (`PLUGIN_DISABLED`), or safe mode is on and it is
   *           not a layout or theme.
   *       500:
   *         description: The plugin failed to start again.
   */
  router.post(
    "/:id/retry",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);

      try {
        const repository = createCurrentPluginRepository();
        const record = await repository.findById(pluginId);
        if (!record) {
          res.status(404).json({ error: "Plugin not found" });
          return;
        }

        // Turning one on goes through the state route, with its checks.
        if (record.state === "disabled") {
          res.status(409).json({
            error: "The plugin is off. Turn it on instead",
            code: "PLUGIN_DISABLED",
          });
          return;
        }

        const { loader } = getPluginRuntime();
        if (!loader.get(pluginId)) {
          res.status(404).json({ error: "Plugin is not present on disk" });
          return;
        }
        if (!mayRunInSafeMode(pluginId, loader.list())) {
          res.status(409).json({
            error:
              "Safe mode is on, so only layout and theme plugins can start",
            code: "SAFE_MODE",
          });
          return;
        }

        await repository.update(pluginId, {
          state: "enabled",
          lastError: null,
        });
        await loader.retry(pluginId);

        databaseLogger.info(`Plugin ${pluginId} restarted`, {
          operation: "plugin_retry",
          pluginId,
        });

        res.json({ id: pluginId, state: loader.get(pluginId)?.state });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        databaseLogger.error(
          `Failed to retry plugin ${pluginId}`,
          error instanceof Error ? error : new Error(message),
          { operation: "plugin_retry" },
        );

        try {
          await createCurrentPluginRepository().update(pluginId, {
            state: "failed",
            lastError: message,
          });
        } catch {
          // Reporting the failure must not mask it.
        }

        res.status(500).json({ error: "Failed to start the plugin" });
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/grants:
   *   post:
   *     summary: Grant a plugin one of its manifest-declared capabilities
   *     description: >
   *       The grant is install-wide, not per-user: it unlocks the capability for
   *       the plugin as a whole. What each call then does with the capability
   *       (e.g. whose hosts ctx.hosts.list() returns) is still scoped to
   *       whichever user's request triggered it.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               capability:
   *                 type: string
   *     responses:
   *       200:
   *         description: The capability is now granted.
   *       400:
   *         description: The capability is not declared in the plugin's manifest.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       404:
   *         description: No such plugin.
   */
  router.post(
    "/:id/grants",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId as string;
      const pluginId = String(req.params.id);
      const { capability } = req.body ?? {};

      if (typeof capability !== "string" || !capability) {
        res.status(400).json({ error: "capability is required" });
        return;
      }

      try {
        const repository = createCurrentPluginRepository();
        const record = await repository.findById(pluginId);
        if (!record) {
          res.status(404).json({ error: "Plugin not found" });
          return;
        }

        let declared: string[] = [];
        try {
          const manifest = JSON.parse(record.manifestJson) as {
            capabilities?: unknown;
          };
          declared = Array.isArray(manifest?.capabilities)
            ? (manifest.capabilities as string[])
            : [];
        } catch {
          declared = [];
        }

        if (!declared.includes(capability)) {
          res.status(400).json({
            error: "This capability is not declared in the plugin's manifest",
          });
          return;
        }

        const grantRepository = createCurrentPluginPermissionGrantRepository();
        const existing = await grantRepository.findGrant(pluginId, capability);
        if (
          !existing &&
          needsHold([capability]).length > 0 &&
          (await holdIfNeeded(req, res, {
            kind: "plugin_grant",
            payload: { pluginId, capabilities: [capability] },
            summary: `give the plugin ${pluginName(record.manifestJson, pluginId)} ${capability}`,
            requesterId: userId,
          }))
        ) {
          return;
        }
        if (!existing) {
          await grantRepository.grant({
            pluginId,
            capability,
            grantedBy: userId,
          });
          invalidatePluginPermissionCache(pluginId);
          await auditPluginAction(req, "grant_plugin_capability", pluginId, {
            capability,
          });
        }

        databaseLogger.info(`Granted ${capability} to plugin ${pluginId}`, {
          operation: "plugin_grant",
          pluginId,
        });

        res.json({ id: pluginId, capability, granted: true });
      } catch (error) {
        databaseLogger.error(
          `Failed to grant ${capability} to plugin ${pluginId}`,
          error instanceof Error ? error : new Error(String(error)),
          { operation: "plugin_grant" },
        );
        res.status(500).json({ error: "Failed to grant the capability" });
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/grants/{capability}:
   *   delete:
   *     summary: Revoke a previously granted plugin capability
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: capability
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The capability is no longer granted.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       404:
   *         description: No such plugin, or the capability was not granted.
   */
  router.delete(
    "/:id/grants/:capability",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      const capability = String(req.params.capability);

      try {
        const revoked =
          await createCurrentPluginPermissionGrantRepository().revoke(
            pluginId,
            capability,
          );
        if (!revoked) {
          res.status(404).json({ error: "That capability was not granted" });
          return;
        }
        invalidatePluginPermissionCache(pluginId);
        await auditPluginAction(req, "revoke_plugin_capability", pluginId, {
          capability,
        });

        databaseLogger.info(`Revoked ${capability} from plugin ${pluginId}`, {
          operation: "plugin_grant_revoke",
          pluginId,
        });

        res.json({ id: pluginId, capability, granted: false });
      } catch (error) {
        databaseLogger.error(
          `Failed to revoke ${capability} from plugin ${pluginId}`,
          error instanceof Error ? error : new Error(String(error)),
          { operation: "plugin_grant_revoke" },
        );
        res.status(500).json({ error: "Failed to revoke the capability" });
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/data:
   *   delete:
   *     summary: Delete everything a plugin stores
   *     description: Drops every table under the plugin's prefix and clears its key/value state, settings and secrets, migration ledger and files. Role permissions stay, and the capabilities the admin agreed to are granted again. The plugin stays installed but is switched off, so nothing is writing while its tables go. It cannot be undone.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: What was removed.
   *       404:
   *         description: No such plugin.
   *       500:
   *         description: Failed to remove the plugin's data.
   */
  router.delete(
    "/:id/data",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      const userId = (req as AuthenticatedRequest).userId;

      try {
        const record = await createCurrentPluginRepository().findById(pluginId);
        if (!record) {
          res.status(404).json({ error: "No such plugin" });
          return;
        }

        if (await isManagedByLinkedServer(pluginId)) {
          res.status(409).json({
            error: "Managed by the linked server",
            code: "MANAGED_BY_SERVER",
          });
          return;
        }

        // The plugin is stopped first: dropping a table out from under a
        // running plugin turns its next query into an error.
        const { deletePluginData } = await import("../manage.js");
        const removed = await deletePluginData(pluginId, userId ?? null);

        databaseLogger.warn(`Removed all data for plugin ${pluginId}`, {
          operation: "plugin_remove_data",
          pluginId,
          userId,
          tables: removed.tables.length,
          kvKeys: removed.kvKeys,
        });
        await auditPluginAction(req, "delete_plugin_data", pluginId, {
          tables: removed.tables.length,
          kvKeys: removed.kvKeys,
        });

        res.json({ id: pluginId, removed });
      } catch (error) {
        databaseLogger.error(
          `Failed to remove data for plugin ${pluginId}`,
          error instanceof Error ? error : new Error(String(error)),
          { operation: "plugin_remove_data" },
        );
        res.status(500).json({ error: "Failed to remove the plugin's data" });
      }
    },
  );
}
