// Installing and updating from a registry.

import type { AuthenticatedRequest } from "../../../types/index.js";
import { type Request, type Response, type Router } from "express";
import { databaseLogger } from "../../logging/logger.js";
import { parsePluginChannel } from "../registry-index.js";
import {
  authenticateJWT,
  requireManagePlugins,
  auditPluginAction,
  sendManageError,
  refuseOnLinkedDesktop,
  ID_PATTERN,
  readCapabilities,
  readVersion,
} from "./shared.js";
import { getErrorMessage } from "../../utils/error-message.js";

export function registerInstallRoutes(router: Router): void {
  /**
   * @openapi
   * /plugins/registry:
   *   get:
   *     summary: List the plugins in every registry that is on
   *     description: >
   *       Fetches the index of every registry that is on (each cached for 15
   *       minutes unless refresh is set), with each one's status under
   *       registries, and merges them with what is installed here: the
   *       installed version, the newest release this build can run, whether an
   *       update asks for new capabilities, and the pin and auto-update choices.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: query
   *         name: refresh
   *         schema:
   *           type: boolean
   *     responses:
   *       200:
   *         description: The registry listing.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       502:
   *         description: The registry could not be reached.
   */
  router.get(
    "/registry",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      try {
        const { listRegistry } = await import("../manage.js");
        const force = req.query.refresh === "1" || req.query.refresh === "true";
        res.json(await listRegistry({ force }));
      } catch (error) {
        databaseLogger.warn("Plugin registry fetch failed", {
          operation: "plugin_registry",
          error: getErrorMessage(error),
        });
        res.status(502).json({
          error: "Could not reach the plugin registry",
          code: "REGISTRY_UNREACHABLE",
        });
      }
    },
  );

  /**
   * @openapi
   * /plugins/update-all:
   *   post:
   *     summary: Update every plugin that has a newer release
   *     description: Skips pinned plugins and any update that asks for new capabilities, which are returned under needsReview for the admin to look at one by one.
   *     tags:
   *       - Plugins
   *     responses:
   *       200:
   *         description: What was updated, what needs review and what failed.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       409:
   *         description: This desktop is linked to a server, which manages its plugins.
   */
  router.post(
    "/update-all",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      if (await refuseOnLinkedDesktop(res)) return;
      try {
        const { updateAllPlugins } = await import("../manage.js");
        const userId = (req as AuthenticatedRequest).userId as string;
        const result = await updateAllPlugins({ userId });
        const inPlace = [
          ...result.updated,
          ...result.failed.filter((failed) => failed.version),
        ];
        for (const done of inPlace) {
          await auditPluginAction(req, "update_plugin", done.id, {
            version: done.version,
          });
        }
        res.json(result);
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to update plugins",
          "plugin_update",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/channel:
   *   post:
   *     summary: Move every installed plugin to one update channel
   *     description: Sets the channel on every installed plugin. Nothing is installed here; the next update check offers what the channel allows. Going back to stable never downgrades a plugin that is on a beta.
   *     tags:
   *       - Plugins
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [channel]
   *             properties:
   *               channel:
   *                 type: string
   *                 enum: [stable, beta]
   *     responses:
   *       200:
   *         description: The plugins whose channel changed.
   *       400:
   *         description: Not a known channel.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       409:
   *         description: This desktop is linked to a server, which manages its plugins.
   */
  router.post(
    "/channel",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const channel = parsePluginChannel(req.body?.channel);
      if (!channel) {
        res.status(400).json({ error: "channel must be stable or beta" });
        return;
      }
      if (await refuseOnLinkedDesktop(res)) return;
      try {
        const { setAllPluginChannels } = await import("../manage.js");
        const result = await setAllPluginChannels(channel);
        await auditPluginAction(req, "update_plugin_options", "*", {
          channel,
          changed: result.changed,
        });
        res.json(result);
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to change the plugin channel",
          "plugin_options",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/install:
   *   post:
   *     summary: Install a plugin from a registry
   *     description: >
   *       Downloads the release, checks its sha256 and signature against the keys of
   *       the registry it comes from, loads it, grants the capabilities it declares and
   *       starts it along with any installed dependency that is off. Without a
   *       version the newest compatible release is used; naming an older one
   *       pins the plugin there. A bundled plugin at its shipped version needs
   *       no download. capabilities must list exactly what the consent prompt
   *       showed; when it differs from what the release asks for, nothing is
   *       downloaded and the answer is 409 CONSENT_MISMATCH with the real list.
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
   *             required:
   *               - capabilities
   *             properties:
   *               version:
   *                 type: string
   *               channel:
   *                 type: string
   *                 enum: [stable, beta]
   *                 description: The channel to follow. beta installs the newest beta when it is newer than stable.
   *               registryId:
   *                 type: string
   *                 description: The registry to install from, official when unset. It must be turned on, and only the official registry can offer an official plugin id.
   *               capabilities:
   *                 type: array
   *                 items:
   *                   type: string
   *     responses:
   *       200:
   *         description: The installed version and the plugin's state.
   *       400:
   *         description: Invalid id, version or capability list, or no capability list.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       404:
   *         description: Not in that registry.
   *       409:
   *         description: Already installed, incompatible, the consent does not match, the registry is off, the id belongs to an official plugin, or managed by a linked server.
   *       502:
   *         description: The registry could not be reached.
   */
  router.post(
    "/:id/install",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      const version = readVersion(req.body);
      const capabilities = readCapabilities(req.body);
      const channel =
        req.body?.channel === undefined
          ? "stable"
          : parsePluginChannel(req.body.channel);
      const registryId =
        req.body?.registryId === undefined ? undefined : req.body.registryId;
      if (
        !ID_PATTERN.test(pluginId) ||
        version === null ||
        capabilities === null ||
        channel === null ||
        (registryId !== undefined &&
          (typeof registryId !== "string" || !ID_PATTERN.test(registryId)))
      ) {
        res.status(400).json({
          error:
            "Invalid plugin id, version, channel, registry or capabilities",
        });
        return;
      }
      if (await refuseOnLinkedDesktop(res)) return;
      try {
        const { installPlugin } = await import("../manage.js");
        const userId = (req as AuthenticatedRequest).userId as string;
        const result = await installPlugin(pluginId, {
          version,
          channel,
          registryId,
          userId,
          capabilities,
        });
        await auditPluginAction(req, "install_plugin", pluginId, {
          version: result.version,
          registryId: registryId ?? "official",
          capabilities,
        });
        res.json(result);
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to install the plugin",
          "plugin_install",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/update:
   *   post:
   *     summary: Update or change the installed version of a plugin
   *     description: >
   *       Swaps in another release from the registry the plugin came from, newer or older.
   *       If the release declares capabilities the installed one does not, the
   *       request must set acceptCapabilities and list exactly those added
   *       capabilities in capabilities, otherwise it answers 409 with code
   *       CAPABILITIES_ADDED (or CONSENT_MISMATCH) and the list. A running plugin is started
   *       again on the new version. Naming a version that is not the newest
   *       pins the plugin to it.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               version:
   *                 type: string
   *               acceptCapabilities:
   *                 type: boolean
   *               capabilities:
   *                 type: array
   *                 items:
   *                   type: string
   *     responses:
   *       200:
   *         description: The new version and the plugin's state.
   *       400:
   *         description: Invalid id or version.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       404:
   *         description: Not installed, or the version is not in the registry.
   *       409:
   *         description: Same version, new capabilities need consent, or managed by a linked server.
   */
  router.post(
    "/:id/update",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      const version = readVersion(req.body);
      const capabilities = readCapabilities(req.body);
      if (
        !ID_PATTERN.test(pluginId) ||
        version === null ||
        capabilities === null
      ) {
        res
          .status(400)
          .json({ error: "Invalid plugin id, version or capabilities" });
        return;
      }
      if (await refuseOnLinkedDesktop(res)) return;
      try {
        const { updatePlugin } = await import("../manage.js");
        const userId = (req as AuthenticatedRequest).userId as string;
        const result = await updatePlugin(pluginId, {
          version,
          userId,
          acceptCapabilities: req.body?.acceptCapabilities === true,
          capabilities,
        });
        await auditPluginAction(req, "update_plugin", pluginId, {
          version: result.version,
        });
        res.json(result);
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to update the plugin",
          "plugin_update",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/switch-registry:
   *   post:
   *     summary: Move a plugin to the developer who took it over, or back
   *     description: >
   *       Installs the newest stable copy of an old official plugin from the
   *       registry named in its signed hand off (or the official copy again),
   *       keeping its data, settings and grants, and makes that registry its
   *       update source. Added capabilities need acceptCapabilities and the
   *       exact list, like an update. Answers 409 with NOT_ADOPTED when there is
   *       no signed hand off, REVOKED for a revoked release, and NEWER_DATA when
   *       this server ran a migration that copy does not ship.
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
   *             required:
   *               - registryId
   *             properties:
   *               registryId:
   *                 type: string
   *               acceptCapabilities:
   *                 type: boolean
   *               capabilities:
   *                 type: array
   *                 items:
   *                   type: string
   *     responses:
   *       200:
   *         description: The new version and the plugin's state.
   *       400:
   *         description: Invalid id, registry or capabilities.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       404:
   *         description: Not installed, or the registry has no copy.
   *       409:
   *         description: No signed hand off, revoked, newer data, consent needed, or managed by a linked server.
   */
  router.post(
    "/:id/switch-registry",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      const registryId = req.body?.registryId;
      const capabilities = readCapabilities(req.body);
      if (
        !ID_PATTERN.test(pluginId) ||
        typeof registryId !== "string" ||
        !ID_PATTERN.test(registryId) ||
        capabilities === null
      ) {
        res
          .status(400)
          .json({ error: "Invalid plugin id, registry or capabilities" });
        return;
      }
      if (await refuseOnLinkedDesktop(res)) return;
      try {
        const { switchPluginRegistry } = await import("../manage.js");
        const userId = (req as AuthenticatedRequest).userId as string;
        const result = await switchPluginRegistry(pluginId, {
          registryId,
          userId,
          acceptCapabilities: req.body?.acceptCapabilities === true,
          capabilities,
        });
        await auditPluginAction(req, "switch_plugin_registry", pluginId, {
          version: result.version,
          registryId,
        });
        res.json(result);
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to switch the plugin",
          "plugin_switch",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/restore-bundled:
   *   post:
   *     summary: Restore the bundled copy of a plugin
   *     description: >
   *       Drops any update downloaded over a plugin that ships with Termix and
   *       loads the copy from the image again, so a broken release can be rolled
   *       back from the layout repair view. The shipped version is pinned so
   *       auto update does not bring the release back. Dependents restart.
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
   *         description: The restored version and the plugin's state.
   *       400:
   *         description: Invalid plugin id.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       409:
   *         description: The plugin has no bundled copy, or a linked server manages it.
   */
  router.post(
    "/:id/restore-bundled",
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
        const { restoreBundledPlugin } = await import("../manage.js");
        const result = await restoreBundledPlugin(pluginId);
        await auditPluginAction(req, "restore_bundled_plugin", pluginId, {
          version: result.version,
        });
        res.json(result);
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to restore the bundled copy",
          "plugin_restore_bundled",
        );
      }
    },
  );
}
