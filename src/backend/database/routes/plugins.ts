// Plugin management: what is installed, and enabling/disabling it.
//
// Distinct from plugin-api-routes.ts, which dispatches traffic INTO a running
// plugin. This is the control plane for the plugins themselves.

import express from "express";
import { registerPublicRoutes } from "./plugins/public.js";
import { registerListRoutes } from "./plugins/list.js";
import { registerRegistryRoutes } from "./plugins/registries.js";
import { registerStateRoutes } from "./plugins/state.js";
import { registerSettingsRoutes } from "./plugins/settings.js";
import { registerInstallRoutes } from "./plugins/install.js";
import { registerInstalledRoutes } from "./plugins/installed.js";
import { registerUploadRoutes } from "./plugins/upload.js";
import { registerAfterUpdateRoutes } from "./plugins-after-update.js";
import {
  auditPluginAction,
  authenticateJWT,
  refuseOnLinkedDesktop,
  requireManagePlugins,
} from "./plugins/shared.js";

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
