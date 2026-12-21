// Installing a plugin file an admin uploads.

import type { AuthenticatedRequest } from "../../../../types/index.js";
import express, { type Request, type Response, type Router } from "express";
import { MAX_UPLOAD_BYTES } from "../../../plugins/manage.js";
import {
  authenticateJWT,
  requireManagePlugins,
  auditPluginAction,
  sendManageError,
  refuseOnLinkedDesktop,
  readCapabilities,
} from "./shared.js";

export function registerUploadRoutes(router: Router): void {
  /**
   * @openapi
   * /plugins/upload:
   *   post:
   *     summary: Upload a .tmxplug to install from a file
   *     description: >
   *       Developer mode only. The body is the raw .tmxplug (at most 50 MB).
   *       The release's .sig may come base64 encoded in the
   *       X-Termix-Plugin-Signature header; an official one makes the file
   *       install as an official plugin, and it may then fill in a plugin
   *       whose download failed.
   *       The file is checked (archive, manifest, plugin API) and held for 30
   *       minutes, but nothing is loaded. The answer lists what it asks for so
   *       the admin can agree, then POST /plugins/upload/{token}/install
   *       installs it. A file can replace an earlier upload with the same id,
   *       never a bundled or registry plugin.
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
   *         description: A token plus the plugin's id, name, version and capabilities.
   *       400:
   *         description: Not a valid .tmxplug or manifest.
   *       403:
   *         description: Developer mode is off, signed plugins are required, or the caller lacks admin.plugins.manage.
   *       409:
   *         description: The id belongs to a bundled or registry plugin, the plugin API does not match, or managed by a linked server.
   *       413:
   *         description: The file is larger than 50 MB.
   */
  router.post(
    "/upload",
    authenticateJWT,
    requireManagePlugins,
    express.raw({
      type: "application/octet-stream",
      limit: MAX_UPLOAD_BYTES,
    }),
    async (req: Request, res: Response) => {
      if (await refuseOnLinkedDesktop(res)) return;
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({
          error: "Send the .tmxplug as application/octet-stream",
          code: "INVALID_ARTIFACT",
        });
        return;
      }
      try {
        const { stageUpload } = await import("../../../plugins/manage.js");
        // The release's .sig, base64 encoded, so an official file installs as
        // official (and may write the tables its 2.8 version left).
        const header = req.get("x-termix-plugin-signature");
        const signature = header
          ? Buffer.from(header, "base64").toString("utf8")
          : null;
        res.json(await stageUpload(req.body, signature));
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to read the uploaded plugin",
          "plugin_upload",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/upload/{token}/install:
   *   post:
   *     summary: Install a plugin uploaded from a file
   *     description: >
   *       Developer mode only. capabilities must list exactly what the upload
   *       asks for, as the consent prompt showed it. The plugin is installed,
   *       granted those capabilities and started, and is marked unverified for
   *       as long as it stays installed.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: token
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
   *               capabilities:
   *                 type: array
   *                 items:
   *                   type: string
   *     responses:
   *       200:
   *         description: The installed version and the plugin's state.
   *       400:
   *         description: Invalid token or capability list.
   *       403:
   *         description: Developer mode is off, signed plugins are required, or the caller lacks admin.plugins.manage.
   *       404:
   *         description: The upload expired or never existed.
   *       409:
   *         description: The consent does not match, the id is taken, or managed by a linked server.
   */
  router.post(
    "/upload/:token/install",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const token = String(req.params.token);
      const capabilities = readCapabilities(req.body);
      if (!/^[a-f0-9]{32}$/.test(token) || capabilities === null) {
        res.status(400).json({ error: "Invalid upload token or capabilities" });
        return;
      }
      if (await refuseOnLinkedDesktop(res)) return;
      try {
        const { installUpload } = await import("../../../plugins/manage.js");
        const userId = (req as AuthenticatedRequest).userId as string;
        const result = await installUpload(token, { userId, capabilities });
        await auditPluginAction(req, "install_plugin_from_file", result.id, {
          version: result.version,
          capabilities,
          verified: false,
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
}
