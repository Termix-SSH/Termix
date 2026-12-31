// Plugin management: what is installed, and enabling/disabling it.
//
// Distinct from plugin-api-routes.ts, which dispatches traffic INTO a running
// plugin. This is the control plane for the plugins themselves.

import express from "express";
import { registerPublicRoutes } from "./public.js";
import { registerListRoutes } from "./list.js";
import { registerRegistryRoutes } from "./registries.js";
import { registerStateRoutes } from "./state.js";
import { registerSettingsRoutes } from "./settings.js";
import { registerInstallRoutes } from "./install.js";
import { registerInstalledRoutes } from "./installed.js";
import { registerUploadRoutes } from "./upload.js";
import { registerAfterUpdateRoutes } from "./plugins-after-update.js";
import {
  auditPluginAction,
  authenticateJWT,
  refuseOnLinkedDesktop,
  requireManagePlugins,
} from "./shared.js";

const router = express.Router();

registerPublicRoutes(router);
registerListRoutes(router);
registerRegistryRoutes(router);
registerStateRoutes(router);
registerSettingsRoutes(router);
registerInstallRoutes(router);
registerInstalledRoutes(router);
registerUploadRoutes(router);

registerAfterUpdateRoutes(router, {
  authenticateJWT,
  requireManagePlugins,
  refuseOnLinkedDesktop,
  audit: auditPluginAction,
});

export default router;
