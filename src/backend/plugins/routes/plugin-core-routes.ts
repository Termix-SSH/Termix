// Core's own routes under /plugin-api/core. They sit under the same prefix
// reverse proxies already bypass for plugin traffic, like /plugin-ws/core.

import express from "express";
import { sendGuestPlugins, sendLoginPlugins } from "./public.js";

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
router.get("/plugins/public", sendGuestPlugins);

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
router.get("/plugins/public-manifest", sendLoginPlugins);

export default router;
