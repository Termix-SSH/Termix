// Core's own routes under /plugin-api/core. They sit under the same prefix
// reverse proxies already bypass for plugin traffic, like /plugin-ws/core.

import express, { type Request, type Response } from "express";
import { databaseLogger } from "../../logging/logger.js";
import {
  listGuestPlugins,
  listPreLoginPlugins,
} from "../../plugins/public-list.js";

const router = express.Router();

/**
 * @openapi
 * /plugin-api/core/plugins/public:
 *   get:
 *     summary: List the plugin frontends anonymous guest pages need
 *     description: >
 *       No auth. This is the reverse-proxy-safe form of GET /plugins/public:
 *       core serves it under the /plugin-api prefix that authenticated
 *       reverse proxies already bypass for plugin traffic.
 *     tags:
 *       - Plugins
 *     responses:
 *       200:
 *         description: Guest-capable plugins.
 */
router.get("/plugins/public", async (_req: Request, res: Response) => {
  try {
    res.json(await listGuestPlugins());
  } catch (error) {
    databaseLogger.error(
      "Failed to list guest plugins",
      error instanceof Error ? error : new Error(String(error)),
      { operation: "plugin_list_public" },
    );
    res.status(500).json({ error: "Failed to list plugins" });
  }
});

/**
 * @openapi
 * /plugin-api/core/plugins/public-manifest:
 *   get:
 *     summary: List the plugin frontends the login screen needs
 *     description: >
 *       No auth. This is the reverse-proxy-safe form of GET
 *       /plugins/public-manifest: core serves it under the /plugin-api
 *       prefix that authenticated reverse proxies already bypass for plugin
 *       traffic.
 *     tags:
 *       - Plugins
 *     responses:
 *       200:
 *         description: Login-capable plugins.
 */
router.get("/plugins/public-manifest", async (_req: Request, res: Response) => {
  try {
    res.json(await listPreLoginPlugins());
  } catch (error) {
    databaseLogger.error(
      "Failed to list login plugins",
      error instanceof Error ? error : new Error(String(error)),
      { operation: "plugin_list_public_manifest" },
    );
    res.status(500).json({ error: "Failed to list plugins" });
  }
});

export default router;
