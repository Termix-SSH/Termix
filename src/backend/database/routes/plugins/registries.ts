// The registries plugins install from.

import { type Request, type Response, type Router } from "express";
import { isLinkedDesktop } from "../../../plugins/manage.js";
import {
  authenticateJWT,
  requireManagePlugins,
  auditPluginAction,
  sendManageError,
  refuseOnLinkedDesktop,
} from "./shared.js";

export function registerRegistryRoutes(router: Router): void {
  /**
   * @openapi
   * /plugins/registries:
   *   get:
   *     summary: List the plugin registries
   *     description: The official registry, which is always on, the community registry and whether it is on, and every custom registry an admin added with its pinned key fingerprint.
   *     tags:
   *       - Plugins
   *     responses:
   *       200:
   *         description: The registries.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   */
  router.get(
    "/registries",
    authenticateJWT,
    requireManagePlugins,
    async (_req: Request, res: Response) => {
      try {
        const { readRegistriesConfig } =
          await import("../../../plugins/registries.js");
        const { officialSource, communitySource } =
          await import("../../../plugins/registry-index.js");
        const config = await readRegistriesConfig();
        res.json({
          managedByServer: await isLinkedDesktop(),
          official: { id: "official", url: officialSource().url },
          community: {
            id: "community",
            url: communitySource().url,
            enabled: config.community.enabled,
          },
          custom: config.custom.map((entry) => ({
            id: entry.id,
            name: entry.name,
            url: entry.url,
            keyId: entry.keyId,
            enabled: entry.enabled,
            addedAt: entry.addedAt,
          })),
        });
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to read plugin registries",
          "plugin_registry",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/registries/preview:
   *   post:
   *     summary: Read a registry index before adding it
   *     description: Fetches the index at url and returns its name, the id it would get, how many plugins it lists and the fingerprint of the key it signs with. Nothing is saved. The index must list a publicKey.
   *     tags:
   *       - Plugins
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - url
   *             properties:
   *               url:
   *                 type: string
   *     responses:
   *       200:
   *         description: What the registry would be added as.
   *       400:
   *         description: Not an https URL, or the index has no publicKey.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       409:
   *         description: The registry is already added.
   *       502:
   *         description: The index could not be read.
   */
  router.post(
    "/registries/preview",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      if (await refuseOnLinkedDesktop(res)) return;
      try {
        const { previewRegistry } =
          await import("../../../plugins/registries.js");
        res.json(await previewRegistry(req.body?.url));
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to read the registry",
          "plugin_registry",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/registries:
   *   post:
   *     summary: Add a custom plugin registry
   *     description: Reads the index again and pins the key it names. keyId must be the fingerprint the preview showed, otherwise the answer is 409 KEY_MISMATCH and nothing is saved. Every plugin installed from it must be signed by that key.
   *     tags:
   *       - Plugins
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - url
   *               - keyId
   *             properties:
   *               url:
   *                 type: string
   *               keyId:
   *                 type: string
   *     responses:
   *       200:
   *         description: The added registry.
   *       400:
   *         description: Not an https URL, no publicKey, or too many registries.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       409:
   *         description: Already added, or the key changed since the preview.
   *       502:
   *         description: The index could not be read.
   */
  router.post(
    "/registries",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      if (await refuseOnLinkedDesktop(res)) return;
      try {
        const { addRegistry } = await import("../../../plugins/registries.js");
        const entry = await addRegistry(req.body?.url, req.body?.keyId);
        await auditPluginAction(
          req,
          "add_plugin_registry",
          entry.id,
          { url: entry.url, keyId: entry.keyId },
          "plugin_registry",
        );
        res.json({
          id: entry.id,
          name: entry.name,
          url: entry.url,
          keyId: entry.keyId,
          enabled: entry.enabled,
          addedAt: entry.addedAt,
        });
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to add the registry",
          "plugin_registry",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/registries/{id}:
   *   patch:
   *     summary: Turn a plugin registry on or off
   *     description: Works for community and custom registries. Plugins already installed from a registry that is off keep running but get no updates.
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
   *               - enabled
   *             properties:
   *               enabled:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: The registry was changed.
   *       400:
   *         description: Invalid body, or the official registry.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       404:
   *         description: No such registry.
   */
  router.patch(
    "/registries/:id",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const enabled = req.body?.enabled;
      if (typeof enabled !== "boolean") {
        res.status(400).json({ error: "enabled must be a boolean" });
        return;
      }
      if (await refuseOnLinkedDesktop(res)) return;
      try {
        const { setRegistryEnabled } =
          await import("../../../plugins/registries.js");
        await setRegistryEnabled(id, enabled);
        await auditPluginAction(
          req,
          enabled ? "enable_plugin_registry" : "disable_plugin_registry",
          id,
          {},
          "plugin_registry",
        );
        res.json({ id, enabled });
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to change the registry",
          "plugin_registry",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/registries/{id}:
   *   delete:
   *     summary: Remove a custom plugin registry
   *     description: Refused with 409 REGISTRY_IN_USE while plugins installed from it remain, since its key has to stay trusted for them to load.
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
   *         description: The registry was removed.
   *       400:
   *         description: Official and community can only be turned off.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       404:
   *         description: No such registry.
   *       409:
   *         description: Plugins from it are still installed.
   */
  router.delete(
    "/registries/:id",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const id = String(req.params.id);
      if (await refuseOnLinkedDesktop(res)) return;
      try {
        const { removeRegistry } =
          await import("../../../plugins/registries.js");
        await removeRegistry(id);
        await auditPluginAction(
          req,
          "remove_plugin_registry",
          id,
          {},
          "plugin_registry",
        );
        res.json({ id });
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to remove the registry",
          "plugin_registry",
        );
      }
    },
  );
}
