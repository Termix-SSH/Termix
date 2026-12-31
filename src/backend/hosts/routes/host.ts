import express from "express";
import { AuthManager } from "../../auth/auth-manager.js";
import { PermissionManager } from "../../rbac/permission-manager.js";
import { rejectSharedCopyWrites } from "../../sync/shared-copy-guard.js";
import { registerTrashRoutes } from "../../trash/routes.js";
import { registerTrashSettingRoutes } from "../../trash/setting-routes.js";
import { registerDeviceAuthRoutes } from "./device-auth-routes.js";
import { registerHostCreateRoutes } from "./host-create-routes.js";
import { registerHostTemplateRoutes } from "./host-template-routes.js";
import { registerHostUpdateRoutes } from "./host-update-routes.js";
import { registerHostReadRoutes } from "./host-read-routes.js";
import { registerHostFolderRoutes } from "./host-folder-routes.js";
import { registerHostCheckRoutes } from "./host-check-routes.js";
import { registerHostNetworkRoutes } from "./host-network-routes.js";
import { registerHostBulkRoutes } from "./host-bulk-routes.js";
import { registerHostDefaultsRoutes } from "./host-defaults-routes.js";
import { registerHostSourceRoutes } from "./host-source-routes.js";
import { registerHostScanRoutes } from "./host-scan-routes.js";
import { registerHostTagRoutes } from "./host-tag-routes.js";
import { registerHostStatusRoutes } from "./host-status-routes.js";
import { registerKnownHostsRoutes } from "./known-hosts-routes.js";
import { registerSmartFolderRoutes } from "./smart-folder-routes.js";

const router = express.Router();
router.use(rejectSharedCopyWrites("host", /^\/db\/host\/(\d+)(?:\/notes)?$/));

const authManager = AuthManager.getInstance();
const permissionManager = PermissionManager.getInstance();
const authenticateJWT = authManager.createAuthMiddleware();
const requireDataAccess = authManager.createDataAccessMiddleware();
// Built once so every host route checks the same guard.
const hostGuards = {
  view: permissionManager.requirePermission("hosts.view"),
  create: permissionManager.requirePermission("hosts.create"),
  edit: permissionManager.requirePermission("hosts.edit"),
  delete: permissionManager.requirePermission("hosts.delete"),
};
registerDeviceAuthRoutes(router, authenticateJWT, hostGuards.view);

registerHostTagRoutes(
  router,
  authenticateJWT,
  permissionManager.requirePermission("admin.settings.manage"),
);

registerHostSourceRoutes(router, {
  authenticateJWT,
  requireViewPermission: hostGuards.view,
  requireCreatePermission: hostGuards.create,
  requireDataAccess,
});

registerHostScanRoutes(router, {
  authenticateJWT,
  requireScanPermission: permissionManager.requirePermission("network.scan"),
  requireViewPermission: hostGuards.view,
  requireCreatePermission: hostGuards.create,
  requireDataAccess,
  requireAdminSettings: permissionManager.requirePermission(
    "admin.settings.manage",
  ),
});

registerSmartFolderRoutes(router, authenticateJWT, hostGuards.view);

registerHostStatusRoutes(router, {
  authenticateJWT,
  requireViewPermission: hostGuards.view,
  requireAdmin: authManager.createAdminMiddleware(),
});

registerTrashSettingRoutes(
  router,
  authenticateJWT,
  permissionManager.requirePermission("admin.settings.manage"),
);
registerTrashRoutes(router, {
  kinds: ["host", "folder"],
  authenticateJWT,
  requireDataAccess,
  requireView: hostGuards.view,
  requireCreate: hostGuards.create,
  requireDelete: hostGuards.delete,
});

registerKnownHostsRoutes(router, {
  authenticateJWT,
  requireViewPermission: hostGuards.view,
  requireEditPermission: hostGuards.edit,
});

const deps = { authenticateJWT, requireDataAccess, hostGuards };
registerHostTemplateRoutes(router, deps);
registerHostCreateRoutes(router, deps);
registerHostUpdateRoutes(router, deps);
registerHostReadRoutes(router, deps);

// File manager recent/pinned/shortcuts and transfer/recent routes moved to
// the file-manager plugin, under /plugin-api/file-manager/, and command
// history to the ssh-terminal plugin, under /plugin-api/ssh-terminal/.

registerHostFolderRoutes(router, {
  authenticateJWT,
  requireViewPermission: hostGuards.view,
  requireEditPermission: hostGuards.edit,
  requireDeletePermission: hostGuards.delete,
  requireCredentialEditPermission:
    permissionManager.requirePermission("credentials.edit"),
  requireDataAccess,
});

registerHostBulkRoutes(
  router,
  authenticateJWT,
  hostGuards.edit,
  requireDataAccess,
);

registerHostCheckRoutes(router, {
  authenticateJWT,
  requireViewPermission: hostGuards.view,
  requireDataAccess,
});

registerHostNetworkRoutes(router, {
  authenticateJWT,
  requireViewPermission: hostGuards.view,
  requireDataAccess,
  requireCreatePermission: hostGuards.create,
});

registerHostDefaultsRoutes(router, {
  authenticateJWT,
  requireEditPermission: hostGuards.edit,
  requireDataAccess,
  requireAdminSettings: permissionManager.requirePermission(
    "admin.settings.manage",
  ),
});

export default router;
