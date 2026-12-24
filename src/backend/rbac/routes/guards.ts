import { AuthManager } from "../../auth/auth-manager.js";
import { PermissionManager } from "../permission-manager.js";

const authManager = AuthManager.getInstance();
export const permissionManager = PermissionManager.getInstance();
export const authenticateJWT = authManager.createAuthMiddleware();
export const requireDataAccess = authManager.createDataAccessMiddleware();
