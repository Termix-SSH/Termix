// The admin page for plugins after the update: what moved into Termix, what
// came back, what stays off, and the old plugins file for offline servers.

import fs from "node:fs";
import path from "node:path";
import express, {
  type Request,
  type RequestHandler,
  type Response,
  type Router,
} from "express";
import { databaseLogger } from "../../logging/logger.js";
import {
  MAX_OFFLINE_BYTES,
  OFFLINE_FILE_NAME,
  readOfflineFile,
} from "../../upgrade/old-plugins/offline.js";

interface Helpers {
  authenticateJWT: RequestHandler;
  requireManagePlugins: RequestHandler;
  refuseOnLinkedDesktop: (res: Response) => Promise<boolean>;
  audit: (
    req: Request,
    action: string,
    pluginId: string,
    details?: Record<string, unknown>,
  ) => Promise<void>;
}

function failed(res: Response, message: string, error: unknown): void {
  databaseLogger.error(message, error, { operation: "old_plugins_route" });
  res.status(500).json({ error: message });
}

export function registerAfterUpdateRoutes(
  router: Router,
  helpers: Helpers,
): void {
  const { authenticateJWT, requireManagePlugins } = helpers;

  /**
   * @openapi
   * /plugins/after-update:
   *   get:
   *     summary: Plugins after the update
   *     description: >
   *       What the first start of this version did with the plugins an older
   *       Termix shipped: the features built in now, and for every plugin
   *       that was on, whether it came back, stays off, failed (with why) or
   *       still waits for a download. afterUpdate is null when this server
   *       never updated from a version that shipped plugins.
   *     tags:
   *       - Plugins
   *     responses:
   *       200:
   *         description: The afterUpdate view, or null.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   */
  router.get(
    "/after-update",
    authenticateJWT,
    requireManagePlugins,
    async (_req: Request, res: Response) => {
      try {
        const { afterUpdateView } =
          await import("../../upgrade/old-plugins/index.js");
        res.json({ afterUpdate: await afterUpdateView() });
      } catch (error) {
        failed(res, "Failed to read the plugins after the update", error);
      }
    },
  );

  /**
   * @openapi
   * /plugins/after-update/{id}/restore:
   *   post:
   *     summary: Turn on or retry a plugin from before the update
   *     description: >
   *       Brings back one plugin from before the update now, from the old
   *       plugins file when it has it, else the official registry, with the
   *       usual signature checks. Turns on one that stayed off, or tries a
   *       failed or waiting one again.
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
   *         description: The plugin's entry after the try.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       404:
   *         description: The plugin was not on before the update.
   *       409:
   *         description: Built into Termix now, or managed by a linked server.
   */
  router.post(
    "/after-update/:id/restore",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      if (await helpers.refuseOnLinkedDesktop(res)) return;
      const pluginId = String(req.params.id);
      try {
        const { readRecord, updateRecord } =
          await import("../../upgrade/old-plugins/record.js");
        const plugins = (await readRecord())?.plugins ?? {};
        const entry = Object.hasOwn(plugins, pluginId)
          ? plugins[pluginId]
          : undefined;
        if (!entry) {
          res
            .status(404)
            .json({ error: "Plugin was not on before the update" });
          return;
        }
        if (entry.status === "retired") {
          res.status(409).json({
            error: "Termix has this look built in now",
            code: "BUILT_IN",
          });
          return;
        }
        await updateRecord((record) => {
          const target = record.plugins[pluginId];
          if (target && target.status !== "back") {
            target.status = "waiting";
            target.nextTryAt = undefined;
          }
        });
        const { dataDir, restoreOne } =
          await import("../../upgrade/old-plugins/restore.js");
        const { loadOfflinePackages } =
          await import("../../upgrade/old-plugins/offline.js");
        const result = await restoreOne(
          pluginId,
          loadOfflinePackages(dataDir()),
        );
        await helpers.audit(req, "plugin_restore_after_update", pluginId, {
          status: result?.status,
        });
        res.json({ plugin: result });
      } catch (error) {
        failed(res, "Failed to bring back the plugin", error);
      }
    },
  );

  /**
   * @openapi
   * /plugins/after-update/file:
   *   post:
   *     summary: Upload the old plugins file
   *     description: >
   *       For servers with no internet. The body is the termix-old-plugins
   *       .tar published with the release (application/octet-stream). It is
   *       saved in the data folder and the plugins still waiting are brought
   *       back from it in the background. Every package in it still has its
   *       official signature checked.
   *     tags:
   *       - Plugins
   *     requestBody:
   *       required: true
   *       content:
   *         application/octet-stream:
   *           schema:
   *             type: string
   *             format: binary
   *     responses:
   *       200:
   *         description: How many plugin packages the file holds.
   *       400:
   *         description: Not an old plugins file.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       409:
   *         description: Managed by a linked server.
   *       413:
   *         description: The file is too large.
   */
  router.post(
    "/after-update/file",
    authenticateJWT,
    requireManagePlugins,
    express.raw({
      type: "application/octet-stream",
      limit: MAX_OFFLINE_BYTES,
    }),
    async (req: Request, res: Response) => {
      if (await helpers.refuseOnLinkedDesktop(res)) return;
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({
          error: "Send the old plugins file as application/octet-stream",
          code: "INVALID_FILE",
        });
        return;
      }
      let count: number;
      try {
        count = readOfflineFile(req.body).size;
      } catch {
        count = 0;
      }
      if (count === 0) {
        res.status(400).json({
          error: "This is not an old plugins file",
          code: "INVALID_FILE",
        });
        return;
      }
      try {
        const { dataDir, runOldPluginRestore } =
          await import("../../upgrade/old-plugins/restore.js");
        const target = path.join(dataDir(), OFFLINE_FILE_NAME);
        try {
          await fs.promises.writeFile(`${target}.part`, req.body);
          await fs.promises.rename(`${target}.part`, target);
        } catch (error) {
          await fs.promises.rm(`${target}.part`, { force: true });
          throw error;
        }
        const { updateRecord } =
          await import("../../upgrade/old-plugins/record.js");
        await updateRecord((record) => {
          for (const entry of Object.values(record.plugins)) {
            if (entry.status === "waiting") entry.nextTryAt = undefined;
          }
        });
        void runOldPluginRestore();
        await helpers.audit(req, "plugin_old_plugins_file", OFFLINE_FILE_NAME, {
          packages: count,
        });
        res.json({ packages: count });
      } catch (error) {
        failed(res, "Failed to save the old plugins file", error);
      }
    },
  );
}
