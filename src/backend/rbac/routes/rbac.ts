// Sharing hosts, folders and credentials, and the roles they are shared with.
// Mounted at /rbac.
import express from "express";
import { registerAccessReviewRoutes } from "./access-review.js";
import { registerCredentialShareRoutes } from "./credential-shares.js";
import { registerFolderShareRoutes } from "./folder-shares.js";
import { registerSharedHostAuthRoutes } from "./host-auth.js";
import { registerHostShareRoutes } from "./host-shares.js";
import { registerRoleMemberRoutes } from "./role-members.js";
import { registerRoleRoutes } from "./roles.js";

const router = express.Router();

registerHostShareRoutes(router);
registerFolderShareRoutes(router);
registerRoleRoutes(router);
registerRoleMemberRoutes(router);
registerCredentialShareRoutes(router);
registerSharedHostAuthRoutes(router);
registerAccessReviewRoutes(router);

export default router;
