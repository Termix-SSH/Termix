// Removing an installed plugin, its options, data and changelog.

import { type Request, type Response, type Router } from "express";
import { createCurrentPluginRepository } from "../../repositories/factory.js";
import { parsePluginChannel } from "../../../plugins/registry-index.js";
import { getHoldSettings } from "../../../auth/admin-holds.js";
import {
  authenticateJWT,
  requireManagePlugins,
  SIGN_IN_CAPABILITIES,
  declaredCapabilities,
  auditPluginAction,
  sendManageError,
  refuseOnLinkedDesktop,
  ID_PATTERN,
} from "./shared.js";

export function registerInstalledRoutes(router: Router): void {
  /**
   * @openapi
   * /plugins/{id}:
   *   delete:
   *     summary: Uninstall a plugin
   *     description: >
   *       Stops the plugin, drops its tables, settings, secrets, grants and
   *       files, and removes it. A plugin that ships with Termix keeps its
   *       files in the image but is marked uninstalled and never loads again
   *       until it is installed from the Plugins tab. Refused while a running
   *       plugin depends on it.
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
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       404:
   *         description: No such plugin.
   *       409:
   *         description: Other running plugins depend on it, it is the default look, or a linked server manages it.
   */
  router.delete(
    "/:id",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      if (!ID_PATTERN.test(pluginId)) {
        res.status(400).json({ error: "Invalid plugin id" });
        return;
      }
      if (await refuseOnLinkedDesktop(res)) return;
      try {
        const record = await createCurrentPluginRepository().findById(pluginId);
        if (
          record &&
          record.state === "enabled" &&
          declaredCapabilities(record.manifestJson).some((capability) =>
            SIGN_IN_CAPABILITIES.includes(capability),
          ) &&
          (await getHoldSettings()).active
        ) {
          res.status(409).json({
            error:
              "Turn this sign-in plugin off first. That change waits for the other admins.",
            code: "TURN_OFF_FIRST",
          });
          return;
        }
        const { uninstallPlugin } = await import("../../../plugins/manage.js");
        const result = await uninstallPlugin(pluginId);
        await auditPluginAction(req, "uninstall_plugin", pluginId, {
          tables: result.removed.tables.length,
        });
        res.json(result);
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to uninstall the plugin",
          "plugin_uninstall",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/options:
   *   patch:
   *     summary: Change a plugin's update choices
   *     description: autoUpdate lets the background check apply new releases that ask for nothing new. pinned holds the plugin at its installed version, which also stops auto-update. channel picks whether betas are offered; going back to stable keeps an installed beta until a stable release passes it.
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
   *               autoUpdate:
   *                 type: boolean
   *               pinned:
   *                 type: boolean
   *               channel:
   *                 type: string
   *                 enum: [stable, beta]
   *     responses:
   *       200:
   *         description: The saved choices.
   *       400:
   *         description: Invalid request body.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       404:
   *         description: No such plugin.
   */
  router.patch(
    "/:id/options",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      const { autoUpdate, pinned } = req.body ?? {};
      const channel =
        req.body?.channel === undefined
          ? undefined
          : parsePluginChannel(req.body.channel);
      if (
        (autoUpdate !== undefined && typeof autoUpdate !== "boolean") ||
        (pinned !== undefined && typeof pinned !== "boolean") ||
        channel === null
      ) {
        res.status(400).json({
          error:
            "autoUpdate and pinned must be booleans and channel stable or beta",
        });
        return;
      }
      try {
        const { setPluginOptions } = await import("../../../plugins/manage.js");
        const result = await setPluginOptions(pluginId, {
          autoUpdate,
          pinned,
          channel,
        });
        await auditPluginAction(req, "update_plugin_options", pluginId, result);
        res.json({ id: pluginId, ...result });
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to save plugin options",
          "plugin_options",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/data:
   *   get:
   *     summary: Summarize what a plugin stores
   *     description: The plugin's tables with row counts, key/value count, stored settings per scope, applied migrations, capability grants and the size of its files folder. No values are returned.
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
   *         description: The summary.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       404:
   *         description: No such plugin.
   */
  router.get(
    "/:id/data",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      try {
        const { getPluginDataSummary } =
          await import("../../../plugins/manage.js");
        res.json({ id: pluginId, ...(await getPluginDataSummary(pluginId)) });
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to read the plugin's data",
          "plugin_data",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/changelog:
   *   get:
   *     summary: Read an installed plugin's release notes
   *     description: The releases in the plugin's CHANGELOG.md, newest first, each with its date, summary and changes. Empty when the plugin ships no changelog.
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
   *         description: The releases.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       404:
   *         description: No such plugin.
   */
  router.get(
    "/:id/changelog",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      try {
        const { getPluginChangelog } =
          await import("../../../plugins/manage.js");
        res.json({
          id: pluginId,
          releases: await getPluginChangelog(pluginId),
        });
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to read the plugin's release notes",
          "plugin_changelog",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/developer-mode:
   *   get:
   *     summary: Read whether plugin developer mode is on
   *     description: Developer mode lets admins install a .tmxplug from a file, without the registry's signature check. The UI shows a banner while it is on.
   *     tags:
   *       - Plugins
   *     responses:
   *       200:
   *         description: Whether developer mode is on, and whether TERMIX_REQUIRE_SIGNED_PLUGINS blocks file installs anyway.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   */
  router.get(
    "/developer-mode",
    authenticateJWT,
    requireManagePlugins,
    async (_req: Request, res: Response) => {
      try {
        const { getDeveloperMode } = await import("../../../plugins/manage.js");
        const { requireSignedPlugins } =
          await import("../../../plugins/trust.js");
        res.json({
          enabled: await getDeveloperMode(),
          signedOnly: requireSignedPlugins(),
        });
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to read developer mode",
          "plugin_developer_mode",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/developer-mode:
   *   put:
   *     summary: Turn plugin developer mode on or off
   *     description: Turning it off drops any file that was uploaded but not installed yet. Plugins already installed from a file keep running and stay marked unverified.
   *     tags:
   *       - Plugins
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - enabled
   *             properties:
   *               enabled:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: The saved value.
   *       400:
   *         description: enabled is not a boolean.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   */
  router.put(
    "/developer-mode",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const enabled = req.body?.enabled;
      if (typeof enabled !== "boolean") {
        res.status(400).json({ error: "enabled must be a boolean" });
        return;
      }
      try {
        const { setDeveloperMode } = await import("../../../plugins/manage.js");
        await setDeveloperMode(enabled);
        await auditPluginAction(req, "plugin_developer_mode", "*", { enabled });
        res.json({ enabled });
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to save developer mode",
          "plugin_developer_mode",
        );
      }
    },
  );
}
